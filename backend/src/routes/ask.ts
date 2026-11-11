import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { askOllama } from "../services/aiAnalysis.js";
import { searchStandardsText } from "../services/standardsSearch.js";
import { scoreText, searchTerms, snippet } from "../utils/searchText.js";

type Kind = "photo" | "video" | "file" | "standard" | "defect";
const ALL_KINDS: Kind[] = ["photo", "video", "file", "standard", "defect"];

interface Interpretation {
  keywords: string[];
  asset: string | null;
  from: string | null;
  to: string | null;
  types: Kind[];
  usedAi: boolean;
}

/** Adds simple singular forms so "valves" also finds "valve". */
function expand(terms: string[]): string[] {
  const out = new Set<string>();
  for (const t of terms) {
    out.add(t);
    if (t.length > 4 && t.endsWith("ies")) out.add(`${t.slice(0, -3)}y`);
    else if (t.length > 4 && t.endsWith("es") && /(sh|ch|x|ss)es$/.test(t)) out.add(t.slice(0, -2));
    else if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss")) out.add(t.slice(0, -1));
  }
  return [...out];
}

function validDate(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  return Number.isNaN(new Date(value).getTime()) ? null : value;
}

/**
 * Turns a plain-English question into search keywords + filters. Uses the
 * local Ollama model when AI is enabled (asked for strict JSON); otherwise,
 * or if the model's answer can't be used, falls back to the question's own
 * words with no filters.
 */
async function interpret(question: string): Promise<Interpretation> {
  const fallback: Interpretation = {
    keywords: searchTerms(question),
    asset: null,
    from: null,
    to: null,
    types: ALL_KINDS,
    usedAi: false,
  };
  const today = new Date().toISOString().slice(0, 10);
  const reply = await askOllama(
    `Today is ${today}. Convert this question about a water engineering archive (site photos, videos, ` +
      `documents/drawings, engineering standards, defects) into a JSON search plan with keys: ` +
      `"keywords" (array of 1-6 short lowercase search words or phrases describing the subject — not dates, ` +
      `not asset names, not words like photo/document), "asset" (asset/site name mentioned, or null), ` +
      `"from" and "to" (YYYY-MM-DD date bounds implied by the question, or null), and "types" (subset of ` +
      `["photo","video","file","standard","defect"] the user wants; all five if unclear). Reply with JSON only.\n\n` +
      `Question: ${question}`,
    [],
    45_000,
    "json",
  );
  if (!reply) return fallback;
  try {
    const plan = JSON.parse(reply) as Record<string, unknown>;
    const keywords = Array.isArray(plan.keywords)
      ? plan.keywords.filter((k): k is string => typeof k === "string").flatMap((k) => searchTerms(k))
      : [];
    const types = Array.isArray(plan.types)
      ? plan.types.filter((t): t is Kind => ALL_KINDS.includes(t as Kind))
      : [];
    return {
      keywords: keywords.length ? [...new Set(keywords)].slice(0, 8) : fallback.keywords,
      asset: typeof plan.asset === "string" && plan.asset.trim() ? plan.asset.trim().slice(0, 100) : null,
      from: validDate(plan.from),
      to: validDate(plan.to),
      types: types.length ? types : ALL_KINDS,
      usedAi: true,
    };
  } catch {
    return fallback;
  }
}

function dateRange(from: string | null, to: string | null) {
  if (!from && !to) return undefined;
  return {
    ...(from ? { gte: new Date(`${from}T00:00:00`) } : {}),
    ...(to ? { lte: new Date(`${to}T23:59:59`) } : {}),
  };
}

export default async function askRoutes(app: FastifyInstance) {
  /**
   * "Ask the archive": natural-language search across photos/videos (AI
   * descriptions, notes, tags, place), documents (name, description, OCR
   * text), standards document pages and defects, with an optional
   * AI-written answer citing the results.
   */
  app.post<{ Body: { question?: string } }>("/api/ask", async (req, reply) => {
    const question = typeof req.body?.question === "string" ? req.body.question.trim().slice(0, 500) : "";
    if (question.length < 3) return reply.code(400).send({ error: "Ask a question (at least 3 characters)" });

    const plan = await interpret(question);
    const terms = expand(plan.keywords);
    const wants = (k: Kind) => plan.types.includes(k);

    let assetIds: string[] | null = null;
    let matchedAssets: { id: string; name: string }[] = [];
    if (plan.asset) {
      const words = searchTerms(plan.asset);
      matchedAssets = await prisma.asset.findMany({
        where: {
          deletedAt: null,
          OR: [{ name: { contains: plan.asset } }, ...(words.length ? [{ AND: words.map((w) => ({ name: { contains: w } })) }] : [])],
        },
        select: { id: true, name: true },
        take: 20,
      });
      // An asset the archive doesn't know becomes an ordinary keyword instead.
      if (matchedAssets.length) assetIds = matchedAssets.map((a) => a.id);
      else terms.push(...searchTerms(plan.asset));
    }
    if (!terms.length && !assetIds) {
      return { question, interpretation: plan, matchedAssets, answer: null, media: [], files: [], standards: [], defects: [] };
    }

    const anyTerm = <T extends string>(fields: T[]) =>
      terms.length ? { OR: terms.flatMap((t) => fields.map((f) => ({ [f]: { contains: t } }))) } : {};

    const mediaKinds = [wants("photo") ? "PHOTO" : null, wants("video") ? "VIDEO" : null].filter(Boolean) as string[];
    const [mediaRows, fileRows, defectRows, standards] = await Promise.all([
      mediaKinds.length
        ? prisma.mediaItem.findMany({
            where: {
              deletedAt: null,
              kind: { in: mediaKinds },
              ...(assetIds ? { assetId: { in: assetIds } } : {}),
              ...(dateRange(plan.from, plan.to) ? { capturedAt: dateRange(plan.from, plan.to) } : {}),
              ...(terms.length
                ? {
                    OR: [
                      ...terms.flatMap((t) =>
                        ["aiDescription", "fileName", "notes", "locationName", "address"].map((f) => ({ [f]: { contains: t } })),
                      ),
                      ...terms.map((t) => ({ tags: { some: { tag: { name: { contains: t } } } } })),
                    ],
                  }
                : {}),
            },
            include: { asset: { select: { id: true, name: true } }, tags: { include: { tag: true } } },
            take: 300,
          })
        : [],
      wants("file")
        ? prisma.fileDocument.findMany({
            where: {
              deletedAt: null,
              ...(assetIds ? { assetId: { in: assetIds } } : {}),
              ...(dateRange(plan.from, plan.to) ? { modifiedAt: dateRange(plan.from, plan.to) } : {}),
              ...anyTerm(["fileName", "description", "ocrText", "category", "relPath"]),
            },
            include: { asset: { select: { id: true, name: true } } },
            take: 200,
          })
        : [],
      wants("defect")
        ? prisma.defect.findMany({
            where: {
              ...(assetIds ? { assetId: { in: assetIds } } : {}),
              ...(dateRange(plan.from, plan.to) ? { createdAt: dateRange(plan.from, plan.to) } : {}),
              ...anyTerm(["title", "description"]),
            },
            include: { asset: { select: { id: true, name: true } } },
            take: 100,
          })
        : [],
      wants("standard") && plan.keywords.length && !assetIds
        ? searchStandardsText(plan.keywords.join(" "), 8).then(async (r) =>
            r.items.length || plan.keywords.length < 2
              ? r.items
              : (await searchStandardsText(plan.keywords.slice(0, 2).join(" "), 8)).items,
          )
        : Promise.resolve([]),
    ]);

    const rank = <T>(rows: T[], text: (r: T) => string) =>
      rows
        .map((r) => ({ r, score: terms.length ? scoreText(text(r), terms) : 1 }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score);

    const media = rank(mediaRows, (m) =>
      [m.aiDescription, m.fileName, m.notes, m.locationName, m.address, m.tags.map((t) => t.tag.name).join(" ")].join(" "),
    )
      .slice(0, 48)
      .map(({ r: m }) => ({
        id: m.id,
        kind: m.kind,
        fileName: m.fileName,
        capturedAt: m.capturedAt,
        description: m.notes || m.aiDescription,
        hasThumbnail: !!m.thumbnailPath,
        asset: m.asset,
      }));
    const files = rank(fileRows, (f) => [f.fileName, f.description, f.category, f.relPath, f.ocrText].join(" "))
      .slice(0, 20)
      .map(({ r: f }) => ({
        id: f.id,
        fileName: f.fileName,
        relPath: f.relPath,
        category: f.category,
        asset: f.asset,
        snippet: f.ocrText && terms.length ? snippet(f.ocrText, terms, 80) : f.description,
      }));
    const defects = rank(defectRows, (d) => `${d.title} ${d.description ?? ""}`)
      .slice(0, 20)
      .map(({ r: d }) => ({ id: d.id, title: d.title, severity: d.severity, status: d.status, asset: d.asset, createdAt: d.createdAt }));

    // A short written answer, grounded only in what was found.
    let answer: string | null = null;
    const total = media.length + files.length + standards.length + defects.length;
    if (plan.usedAi && total) {
      const sources = [
        ...standards.slice(0, 5).map((s) => `Standard "${s.profile.name}", ${s.filename} page ${s.page}: ${s.snippet.replace(/\[\[|\]\]/g, "")}`),
        ...media.slice(0, 8).map((m) => `${m.kind === "VIDEO" ? "Video" : "Photo"} ${m.fileName}${m.asset ? ` (asset ${m.asset.name})` : ""}${m.capturedAt ? `, ${m.capturedAt.toISOString().slice(0, 10)}` : ""}: ${m.description ?? ""}`),
        ...files.slice(0, 5).map((f) => `Document ${f.fileName}${f.asset ? ` (asset ${f.asset.name})` : ""}: ${(f.snippet ?? "").replace(/\[\[|\]\]/g, "")}`),
        ...defects.slice(0, 5).map((d) => `Defect "${d.title}" (${d.severity}, ${d.status})${d.asset ? ` on ${d.asset.name}` : ""}`),
      ];
      answer = await askOllama(
        `Answer the question in 2-4 plain sentences using ONLY the archive results below. Mention specific ` +
          `items (file names, standard and page) where useful. If the results don't answer it, say what was ` +
          `found instead. No preamble.\n\nQuestion: ${question}\n\nResults:\n${sources.map((s, i) => `${i + 1}. ${s}`).join("\n")}`,
        [],
        60_000,
      );
    }

    return {
      question,
      interpretation: { ...plan, keywords: plan.keywords },
      aiEnabled: config.aiVisionEnabled,
      matchedAssets,
      answer,
      media,
      files,
      standards,
      defects,
    };
  });
}
