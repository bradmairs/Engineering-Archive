import fs from "node:fs/promises";
import path from "node:path";
import { config, PHOTO_EXTENSIONS } from "../config.js";
import { askOllama } from "./aiAnalysis.js";
import { extractOfficeText, firstPageImage, pdfText } from "./fileNameSuggest.js";

export class AiUnavailable extends Error {}

const OFFICE_EXTENSIONS = new Set([".xlsx", ".xlsm", ".docx", ".docm", ".pptx"]);

function requireAi() {
  if (!config.aiVisionEnabled || !config.ollamaVisionModel) throw new AiUnavailable("AI analysis is turned off on this server");
}

/** What the model can read from a file: its text, or for images and scans, a picture of it. */
async function readForModel(relPath: string, pdfPages: number): Promise<{ text?: string; images?: string[] }> {
  const abs = path.join(config.filesRoot, relPath);
  const ext = path.extname(relPath).toLowerCase();
  if (PHOTO_EXTENSIONS.has(ext)) {
    const image = await fs.readFile(abs, { encoding: "base64" }).catch(() => null);
    return image ? { images: [image] } : {};
  }
  if (ext === ".pdf") {
    const text = await pdfText(abs, pdfPages);
    if (text.length >= 60) return { text: text.slice(0, 6000) };
    const image = await firstPageImage(abs);
    return image ? { images: [image] } : {};
  }
  if (OFFICE_EXTENSIONS.has(ext)) {
    const text = await extractOfficeText(abs, ext);
    return text ? { text } : {};
  }
  if ([".txt", ".csv", ".md"].includes(ext)) {
    const text = await fs.readFile(abs, "utf8").catch(() => "");
    return text.trim() ? { text: text.slice(0, 6000) } : {};
  }
  return {};
}

/** The first {...} object in a model reply, parsed; null if there isn't a valid one. */
export function extractJsonObject(reply: string): Record<string, unknown> | null {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(reply.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const shortText = (v: unknown, max = 120) =>
  typeof v === "string" && v.trim() && !/^(null|none|n\/a|unknown|-)$/i.test(v.trim()) ? v.trim().slice(0, max) : undefined;

function isoDate(v: unknown): string | undefined {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v.trim())) return undefined;
  const d = new Date(`${v.trim()}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v.trim() ? undefined : v.trim();
}

export interface DrawingDetailSuggestion {
  title?: string;
  drawingNumber?: string;
  revision?: string;
  discipline?: string;
  status?: string;
  drawingDate?: string;
  description?: string;
}

/** Keeps only well-formed fields from the model's JSON. */
export function cleanDrawingDetails(raw: Record<string, unknown>): DrawingDetailSuggestion {
  const out: DrawingDetailSuggestion = {
    title: shortText(raw.title, 200),
    drawingNumber: shortText(raw.drawingNumber, 60),
    revision: shortText(raw.revision, 20)?.replace(/^rev(ision)?\.?\s*/i, ""),
    discipline: shortText(raw.discipline, 40)?.toLowerCase(),
    status: shortText(raw.status, 40)?.toLowerCase(),
    drawingDate: isoDate(raw.drawingDate),
    description: shortText(raw.description, 600),
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v)) as DrawingDetailSuggestion;
}

export function aiEnabled(): boolean {
  return config.aiVisionEnabled && !!config.ollamaVisionModel;
}

/** Asks the model for register details from one drawing's text and/or image (its title block). Null on no/odd answer. */
export async function drawingDetailsFrom(
  input: { text?: string; images?: string[] },
  fileName: string,
): Promise<DrawingDetailSuggestion | null> {
  const prompt =
    "You are reading an engineering drawing for a water/wastewater drawing register. From its title block and " +
    "content, reply with ONLY a JSON object with these keys (use null when not clearly stated — never guess):\n" +
    '{"drawingNumber": string, "title": string, "revision": string (just the letter/number, e.g. "B"), ' +
    '"discipline": one of civil|mechanical|electrical|structural|process|instrumentation|architectural, ' +
    '"status": e.g. "draft", "for approval", "issued for construction", "as built", ' +
    '"drawingDate": "YYYY-MM-DD", "description": one sentence on what the drawing shows}\n' +
    `File name: ${fileName}` +
    (input.text ? `\n\nDrawing text:\n${input.text}` : "");
  const reply = await askOllama(prompt, input.images ?? [], 120_000);
  const parsed = reply ? extractJsonObject(reply) : null;
  return parsed ? cleanDrawingDetails(parsed) : null;
}

/** Reads a drawing's title block (text or image) and suggests its register details. Nothing is saved. */
export async function suggestDrawingDetails(relPath: string, fileName: string): Promise<DrawingDetailSuggestion> {
  requireAi();
  const input = await readForModel(relPath, 1);
  const details = await drawingDetailsFrom(input, fileName);
  if (!details) throw new AiUnavailable("The AI model's answer couldn't be read — try again");
  return details;
}

/** Names a whole drawing set from its sheets (and its cover sheet's text). Null on no/odd answer. */
export async function nameDrawingSet(
  sheets: { drawingNumber?: string | null; title: string }[],
  coverText: string,
  fileName: string,
): Promise<{ name: string; description?: string } | null> {
  const list = sheets
    .slice(0, 80)
    .map((d, i) => `${i + 1}. ${d.drawingNumber ? `${d.drawingNumber} — ` : ""}${d.title}`)
    .join("\n");
  const reply = await askOllama(
    "These are the sheets of one engineering drawing set from a water/wastewater archive. Reply with ONLY a JSON " +
      'object {"name": the set\'s name as an engineer would file it — project or site, scope, and set type, at most ' +
      '10 words, e.g. "Hillcrest Pump Station Upgrade — Mechanical Drawings"; "description": one sentence on what ' +
      "the set covers}.\n" +
      `Uploaded file name: ${fileName}\nSheets:\n${list}` +
      (coverText ? `\n\nCover sheet text:\n${coverText.slice(0, 3000)}` : ""),
    [],
    120_000,
  );
  const parsed = reply ? extractJsonObject(reply) : null;
  const name = parsed && shortText(parsed.name, 150);
  if (!name) return null;
  const description = shortText(parsed.description, 600);
  return description ? { name, description } : { name };
}

/** A short plain-English summary of a document or drawing. */
export async function summarizeDocument(relPath: string, fileName: string): Promise<string> {
  requireAi();
  const input = await readForModel(relPath, 3);
  if (!input.text && !input.images) throw new AiUnavailable("Couldn't read any text or page image from this file to summarise");
  const reply = await askOllama(
    "Summarise this document from a water/wastewater engineering archive in 2-4 plain sentences for an engineer " +
      "deciding whether to open it: what it is, which site/asset/project it concerns, and its key facts or " +
      `findings. Reply with only the summary.\nFile name: ${fileName}` +
      (input.text ? `\n\nDocument text:\n${input.text}` : ""),
    input.images ?? [],
    120_000,
  );
  const summary = reply?.replace(/^["'\s]+|["'\s]+$/g, "").slice(0, 1500);
  if (!summary) throw new AiUnavailable("The AI model didn't answer — try again");
  return summary;
}

export interface SearchIntent {
  keywords: string[];
  from?: string;
  to?: string;
}

/** Keeps only usable keywords (max 4) and valid dates from the model's JSON. */
export function cleanSearchIntent(raw: Record<string, unknown>): SearchIntent {
  const keywords = Array.isArray(raw.keywords)
    ? [...new Set(raw.keywords.map((k) => shortText(k, 60)).filter((k): k is string => !!k))].slice(0, 4)
    : [];
  const intent: SearchIntent = { keywords };
  const from = isoDate(raw.from);
  const to = isoDate(raw.to);
  if (from) intent.from = from;
  if (to) intent.to = to;
  return intent;
}

/** Turns a plain-English question into search keywords and an optional date range. */
export async function interpretSearch(question: string, today = new Date()): Promise<SearchIntent> {
  requireAi();
  const reply = await askOllama(
    "Turn this question about a water/wastewater engineering archive (sites/assets, photos, videos, documents, " +
      "drawings) into a search. Reply with ONLY a JSON object: " +
      '{"keywords": [1-4 short search terms, most specific first — site names, equipment, document types; no filler words like photos/show/find], ' +
      '"from": "YYYY-MM-DD" or null, "to": "YYYY-MM-DD" or null}. ' +
      `Today is ${today.toISOString().slice(0, 10)}; only set dates when the question gives a time.\n` +
      `Question: ${question}`,
    [],
    60_000,
  );
  if (!reply) throw new AiUnavailable("The AI model didn't answer — try again");
  const parsed = extractJsonObject(reply);
  const intent = parsed ? cleanSearchIntent(parsed) : { keywords: [] };
  return intent.keywords.length ? intent : { ...intent, keywords: [question.trim().slice(0, 60)] };
}
