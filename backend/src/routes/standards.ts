import { createReadStream, createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { MultipartFile } from "@fastify/multipart";
import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
import { extractStandardsDocumentText } from "../services/standardsText.js";
import { searchStandardsText } from "../services/standardsSearch.js";
import { parseRulesText, resolveEffectiveRules, summarizeRules } from "../services/standardsRules.js";
import { contentDisposition } from "../utils/contentDisposition.js";
import { mimeForExt } from "../utils/mime.js";

function sanitizeSegment(input: string): string {
  return input.replace(/[/\\:*?"<>|]/g, "_").trim().slice(0, 150) || "document";
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

const INLINE_SAFE_MIME = new Set(["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp", "text/plain"]);

interface ProfileBody {
  slug?: string;
  name?: string;
  description?: string | null;
  extendsSlug?: string | null;
  abstract?: boolean;
  category?: string | null;
  jurisdiction?: string | null;
  rulesYaml?: string;
}

/**
 * Admin-write/viewer-read CRUD for engineering standards profiles + their
 * reference documents (council design manuals, AS/NZS clauses, etc.) —
 * kept separate from the general Files browser. Registered in the outer
 * protectedApp group (not the nested adminApp one), same as fileRoutes, so
 * viewers get read access via blockViewerWrites alone. The read-only
 * external API these feed (for the Siris Engineering Reviewer app) lives
 * in routes/external.ts.
 */
export default async function standardsRoutes(app: FastifyInstance) {
  app.get("/api/standards", async () => {
    const profiles = await prisma.standardsProfile.findMany({
      orderBy: { name: "asc" },
      include: { _count: { select: { documents: true } } },
    });
    return {
      items: profiles.map((p) => ({
        ...p,
        documentCount: p._count.documents,
        ...summarizeRules(p.rulesYaml),
      })),
    };
  });

  app.post<{ Body: ProfileBody }>("/api/standards", async (req, reply) => {
    const { slug, name, rulesYaml } = req.body;
    if (!slug || !SLUG_RE.test(slug)) {
      return reply.code(400).send({ error: "slug is required and must be lowercase alphanumeric/hyphens" });
    }
    if (!name) return reply.code(400).send({ error: "name is required" });

    try {
      if (rulesYaml) parseRulesText(rulesYaml);
    } catch (err) {
      return reply.code(400).send({ error: `Invalid rules: ${(err as Error).message}` });
    }

    try {
      const profile = await prisma.standardsProfile.create({
        data: {
          slug,
          name,
          description: req.body.description ?? null,
          extendsSlug: req.body.extendsSlug ?? null,
          abstract: req.body.abstract ?? false,
          category: req.body.category ?? null,
          jurisdiction: req.body.jurisdiction ?? null,
          rulesYaml: rulesYaml ?? "",
        },
      });
      await logAction(req, "standards.create", "StandardsProfile", profile.id, { slug: profile.slug });
      return reply.code(201).send(profile);
    } catch {
      return reply.code(409).send({ error: `A standard with slug '${slug}' already exists` });
    }
  });

  // Reader-facing detail: the stored profile plus everything a person browsing
  // it wants resolved — its own parsed rules, the effective rule set after
  // its extends chain is merged (what the Reviewer will apply), inherited
  // reference documents, and which profiles build on it.
  app.get<{ Params: { id: string } }>("/api/standards/:id", async (req, reply) => {
    const profile = await prisma.standardsProfile.findUnique({
      where: { id: req.params.id },
      include: { documents: { orderBy: { uploadedAt: "desc" } } },
    });
    if (!profile) return reply.code(404).send({ error: "not found" });

    const all = await prisma.standardsProfile.findMany({
      select: { id: true, slug: true, name: true, extendsSlug: true, rulesYaml: true },
    });
    const bySlug = new Map(all.map((p) => [p.slug, p]));

    let rules: ReturnType<typeof parseRulesText> = [];
    let rulesError: string | null = null;
    try {
      rules = parseRulesText(profile.rulesYaml);
    } catch (err) {
      rulesError = (err as Error).message;
    }

    const resolved = resolveEffectiveRules(profile.slug, bySlug);
    const ancestorIds = resolved.ancestors.map((a) => a.id);
    const inheritedDocs = ancestorIds.length
      ? await prisma.standardsDocument.findMany({
          where: { profileId: { in: ancestorIds } },
          orderBy: { uploadedAt: "desc" },
        })
      : [];
    const refById = new Map(all.map((p) => [p.id, { id: p.id, slug: p.slug, name: p.name }]));

    return {
      ...profile,
      rules,
      rulesError,
      effectiveRules: resolved.rules,
      ancestors: resolved.ancestors,
      missingParent: resolved.missingParent,
      warnings: resolved.warnings,
      inheritedDocuments: inheritedDocs.map((d) => ({ ...d, profile: refById.get(d.profileId)! })),
      children: all
        .filter((p) => p.extendsSlug === profile.slug)
        .map((p) => ({ id: p.id, slug: p.slug, name: p.name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  });

  // Every reference document across all standards, for the cross-standard
  // "Documents" library view.
  /** Full-text search inside every standards document, page by page. */
  app.get<{ Querystring: { q?: string; limit?: string } }>("/api/standards/search", async (req) =>
    searchStandardsText(req.query.q ?? "", Number(req.query.limit ?? 40)),
  );

  /** Re-runs text extraction for one document (e.g. after enabling OCR). */
  app.post<{ Params: { id: string; docId: string } }>(
    "/api/standards/:id/documents/:docId/reindex",
    async (req, reply) => {
      const doc = await prisma.standardsDocument.findUnique({ where: { id: req.params.docId } });
      if (!doc || doc.profileId !== req.params.id) return reply.code(404).send({ error: "not found" });
      const pages = await extractStandardsDocumentText(doc.id);
      return { pagesWithText: pages };
    },
  );

  app.get("/api/standard-documents", async () => {
    const docs = await prisma.standardsDocument.findMany({
      orderBy: { uploadedAt: "desc" },
      include: { profile: { select: { id: true, slug: true, name: true, category: true, jurisdiction: true } } },
    });
    return { items: docs.map(({ storagePath: _storagePath, ...d }) => d) };
  });

  app.put<{ Params: { id: string }; Body: ProfileBody }>("/api/standards/:id", async (req, reply) => {
    const existing = await prisma.standardsProfile.findUnique({ where: { id: req.params.id } });
    if (!existing) return reply.code(404).send({ error: "not found" });

    const { slug, name, rulesYaml } = req.body;
    if (slug !== undefined && !SLUG_RE.test(slug)) {
      return reply.code(400).send({ error: "slug must be lowercase alphanumeric/hyphens" });
    }
    if (name !== undefined && !name) {
      return reply.code(400).send({ error: "name cannot be empty" });
    }
    if (rulesYaml !== undefined) {
      try {
        parseRulesText(rulesYaml);
      } catch (err) {
        return reply.code(400).send({ error: `Invalid rules: ${(err as Error).message}` });
      }
    }

    try {
      const updated = await prisma.standardsProfile.update({
        where: { id: existing.id },
        data: {
          slug: slug ?? undefined,
          name: name ?? undefined,
          description: req.body.description !== undefined ? req.body.description : undefined,
          extendsSlug: req.body.extendsSlug !== undefined ? req.body.extendsSlug : undefined,
          abstract: req.body.abstract !== undefined ? req.body.abstract : undefined,
          category: req.body.category !== undefined ? req.body.category : undefined,
          jurisdiction: req.body.jurisdiction !== undefined ? req.body.jurisdiction : undefined,
          rulesYaml: rulesYaml ?? undefined,
        },
      });
      await logAction(req, "standards.update", "StandardsProfile", updated.id, { slug: updated.slug });
      return updated;
    } catch {
      return reply.code(409).send({ error: `A standard with slug '${slug}' already exists` });
    }
  });

  app.delete<{ Params: { id: string } }>("/api/standards/:id", async (req, reply) => {
    const existing = await prisma.standardsProfile.findUnique({
      where: { id: req.params.id },
      include: { documents: true },
    });
    if (!existing) return reply.code(404).send({ error: "not found" });

    for (const doc of existing.documents) {
      await fs.unlink(path.join(config.standardsDocsDir, doc.storagePath)).catch(() => undefined);
    }
    // Document rows are removed by the DB's onDelete: Cascade.
    await prisma.standardsProfile.delete({ where: { id: existing.id } });
    await logAction(req, "standards.delete", "StandardsProfile", existing.id, { slug: existing.slug });
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string } }>("/api/standards/:id/documents", async (req, reply) => {
    const profile = await prisma.standardsProfile.findUnique({ where: { id: req.params.id } });
    if (!profile) return reply.code(404).send({ error: "not found" });

    // The file has to be streamed to disk *inside* the parts loop: moving on to
    // the next part without draining the file stream stalls the request once
    // the file is bigger than the stream's buffer (~64 KB), so a real PDF would
    // hang forever. `description` may arrive before or after the file.
    const fields: Record<string, string> = {};
    let saved: { filename: string; mimetype: string; ext: string; storagePath: string; absPath: string } | null = null;
    let tooLarge: string | null = null;
    for await (const part of req.parts()) {
      if (part.type !== "file") {
        fields[part.fieldname] = String(part.value);
        continue;
      }
      if (saved || tooLarge) {
        part.file.resume();
        continue;
      }
      const ext = path.extname(part.filename || "").toLowerCase();
      const storagePath = `${profile.id}/${Date.now()}-${sanitizeSegment(part.filename || `document${ext}`)}`;
      const absPath = path.join(config.standardsDocsDir, storagePath);
      await fs.mkdir(path.dirname(absPath), { recursive: true });
      try {
        await pipeline(part.file, createWriteStream(absPath));
      } catch (err) {
        // Don't leave a partial file behind (matters more now that many files
        // are uploaded in one go and some may exceed the size limit).
        await fs.unlink(absPath).catch(() => undefined);
        if ((err as { code?: string }).code !== "FST_REQ_FILE_TOO_LARGE") throw err;
        tooLarge = part.filename;
        continue;
      }
      if (part.file.truncated) {
        await fs.unlink(absPath).catch(() => undefined);
        tooLarge = part.filename;
        continue;
      }
      saved = { filename: part.filename, mimetype: part.mimetype, ext, storagePath, absPath };
    }
    if (tooLarge) return reply.code(413).send({ error: `"${tooLarge}" is larger than the 100 MB upload limit` });
    if (!saved) return reply.code(400).send({ error: "No file uploaded (expected a 'file' part)" });
    const { storagePath, absPath, ext } = saved;
    const filePart = { filename: saved.filename, mimetype: saved.mimetype };

    const stat = await fs.stat(absPath);

    const doc = await prisma.standardsDocument.create({
      data: {
        profileId: profile.id,
        filename: filePart.filename || path.basename(storagePath),
        storagePath,
        fileSize: stat.size,
        mimeType: filePart.mimetype || mimeForExt(ext),
        description: fields.description || null,
      },
    });
    await logAction(req, "standards.document.upload", "StandardsDocument", doc.id, {
      profileSlug: profile.slug,
      filename: doc.filename,
    });
    // Index its text in the background so it shows up in document search.
    void extractStandardsDocumentText(doc.id).catch((err) => req.log.warn(err, "standards text extraction failed"));
    return reply.code(201).send(doc);
  });

  // Download by default; `?inline=1` lets the browser show it in place
  // (in-app viewer / new tab) — but only for types a browser renders safely
  // as a passive document. Anything else still downloads.
  app.get<{ Params: { id: string; docId: string }; Querystring: { inline?: string } }>(
    "/api/standards/:id/documents/:docId",
    async (req, reply) => {
      const doc = await prisma.standardsDocument.findUnique({ where: { id: req.params.docId } });
      if (!doc || doc.profileId !== req.params.id) return reply.code(404).send();
      const abs = path.join(config.standardsDocsDir, doc.storagePath);
      const mime = doc.mimeType || mimeForExt(path.extname(doc.filename));
      const inline = req.query.inline === "1" && INLINE_SAFE_MIME.has(mime.toLowerCase());
      reply.header("Content-Type", mime);
      reply.header("Content-Disposition", contentDisposition(inline ? "inline" : "attachment", doc.filename));
      reply.header("Cache-Control", "private, max-age=0, must-revalidate");
      return reply.send(createReadStream(abs));
    },
  );

  app.delete<{ Params: { id: string; docId: string } }>(
    "/api/standards/:id/documents/:docId",
    async (req, reply) => {
      const doc = await prisma.standardsDocument.findUnique({ where: { id: req.params.docId } });
      if (!doc || doc.profileId !== req.params.id) return reply.code(404).send({ error: "not found" });

      await fs.unlink(path.join(config.standardsDocsDir, doc.storagePath)).catch(() => undefined);
      await prisma.standardsDocument.delete({ where: { id: doc.id } });
      await logAction(req, "standards.document.delete", "StandardsDocument", doc.id, { filename: doc.filename });
      return reply.code(204).send();
    },
  );
}
