import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { unzipSync } from "fflate";
import { config, PHOTO_EXTENSIONS } from "../config.js";
import { askOllama } from "./aiAnalysis.js";

type Suggestion = { ok: true; name: string } | { ok: false; status: number; error: string };

const PROMPT =
  "You are naming a file for a water/wastewater engineering archive. Based on the content, reply with ONLY a " +
  "concise descriptive title of at most 8 words, in Title Case, no file extension, no quotes, no punctuation " +
  "other than hyphens. Include the document type and any project, asset, or reference number that is clearly " +
  'stated (for example "Culvert 12 Hydraulic Design Report" or "Stormwater Drainage Plan Sheet 3").';

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    const proc = spawn(cmd, args, { stdio: ["ignore", "pipe", "ignore"], timeout: 60_000 });
    let out = "";
    proc.stdout.on("data", (d) => (out += d));
    proc.on("error", () => resolve(""));
    proc.on("close", () => resolve(out));
  });
}

export async function firstPageImage(pdfPath: string): Promise<string | null> {
  const dir = path.join(os.tmpdir(), `suggest-${randomUUID()}`);
  await fs.mkdir(dir, { recursive: true });
  try {
    await run("pdftoppm", ["-jpeg", "-r", "100", "-f", "1", "-l", "1", pdfPath, path.join(dir, "page")]);
    const file = (await fs.readdir(dir)).find((f) => f.endsWith(".jpg"));
    return file ? await fs.readFile(path.join(dir, file), { encoding: "base64" }) : null;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** The text layer of a PDF's first pages, whitespace-collapsed; "" for a scan with no text. */
export async function pdfText(pdfPath: string, pages = 2): Promise<string> {
  return (await run("pdftotext", ["-l", String(pages), "-layout", pdfPath, "-"])).replace(/\s+/g, " ").trim();
}

/** Turns the model's reply into a safe base name (no extension, no path characters). */
export function cleanSuggestedTitle(raw: string): string {
  const line = raw.split("\n").find((l) => l.trim()) ?? "";
  return line
    .replace(/^["'`*#\s-]+|["'`*\s.]+$/g, "")
    .replace(/\.(pdf|docx?|xlsx?|png|jpe?g|tiff?|dwg)$/i, "")
    .replace(/[<>:"|?*\\/\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
}

export const OFFICE_EXTENSIONS = new Set([".xlsx", ".xlsm", ".docx", ".docm", ".pptx"]);
const MAX_OFFICE_BYTES = 50 * 1024 * 1024;

function decodeXml(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function textRuns(xml: string, tag: string, limit: number): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`, "g");
  const parts: string[] = [];
  let total = 0;
  for (let m = re.exec(xml); m && total < limit; m = re.exec(xml)) {
    const t = decodeXml(m[1]).trim();
    if (t) {
      parts.push(t);
      total += t.length + 1;
    }
  }
  return parts.join(" ").slice(0, limit);
}

/**
 * Pulls a short text sample out of an Office Open XML file (a zip of XML):
 * sheet names + cell text for spreadsheets, body text for Word, slide text
 * for PowerPoint. A bigger `limit` reads further, for search. Returns null if it can't be read.
 */
export async function extractOfficeText(abs: string, ext: string, limit = 3000): Promise<string | null> {
  try {
    const stat = await fs.stat(abs);
    if (stat.size > MAX_OFFICE_BYTES) return null;
    const wanted = (name: string) =>
      ext === ".pptx"
        ? (limit > 3000 ? /^ppt\/slides\/slide\d+\.xml$/ : /^ppt\/slides\/slide[1-3]\.xml$/).test(name)
        : ext === ".docx" || ext === ".docm"
          ? name === "word/document.xml"
          : name === "xl/workbook.xml" || name === "xl/sharedStrings.xml";
    const files = unzipSync(new Uint8Array(await fs.readFile(abs)), { filter: (f) => wanted(f.name) });
    const dec = (name: string) => (files[name] ? new TextDecoder().decode(files[name]) : "");

    if (ext === ".pptx") {
      return Object.keys(files).sort().map((n) => textRuns(dec(n), "a:t", Math.max(800, limit / 20))).join(" ").trim() || null;
    }
    if (ext === ".docx" || ext === ".docm") {
      return textRuns(dec("word/document.xml"), "w:t", limit) || null;
    }
    const sheets = [...dec("xl/workbook.xml").matchAll(/<sheet\s[^>]*name="([^"]*)"/g)].map((m) => decodeXml(m[1]));
    const cells = textRuns(dec("xl/sharedStrings.xml"), "t", Math.max(2500, limit));
    const out = [sheets.length ? `Sheet names: ${sheets.join(", ")}.` : "", cells ? `Cell text: ${cells}` : ""].join(" ").trim();
    return out || null;
  } catch {
    return null;
  }
}

export async function suggestDocumentName(relPath: string): Promise<Suggestion> {
  if (!config.aiVisionEnabled || !config.ollamaVisionModel) {
    return { ok: false, status: 400, error: "AI analysis is turned off on this server" };
  }
  const abs = path.join(config.filesRoot, relPath);
  const ext = path.extname(relPath).toLowerCase();

  let reply: string | null = null;
  if (PHOTO_EXTENSIONS.has(ext)) {
    const image = await fs.readFile(abs, { encoding: "base64" }).catch(() => null);
    if (image) reply = await askOllama(PROMPT, [image]);
  } else if (ext === ".pdf") {
    const text = await pdfText(abs);
    if (text.length >= 60) {
      reply = await askOllama(`${PROMPT}\n\nDocument text (first pages):\n${text.slice(0, 3000)}`);
    } else {
      // Scanned PDF with no text layer — look at the first page instead.
      const image = await firstPageImage(abs);
      if (image) reply = await askOllama(PROMPT, [image]);
    }
  } else {
    // Office files: sample their text. Anything else (or unreadable): tidy the filename.
    const sample = OFFICE_EXTENSIONS.has(ext) ? await extractOfficeText(abs, ext) : null;
    const fileName = path.basename(relPath, ext);
    reply = await askOllama(
      sample
        ? `${PROMPT}\n\nThe current filename is usually already meaningful: keep its main subject and any reference ` +
            `numbers, and use the contents only to add missing detail or fix an unclear name.\n` +
            `Current filename: ${fileName}\nFile contents (sample):\n${sample}`
        : `Tidy this filename into a clean Title Case title of at most 8 words, no extension, no quotes. Keep its ` +
            `meaning and any reference numbers; do NOT add words or details it doesn't contain. ` +
            `Reply with only the title.\nFilename: ${fileName}`,
    );
  }

  if (!reply) return { ok: false, status: 502, error: "The AI model didn't return a suggestion — try again" };
  const name = cleanSuggestedTitle(reply);
  if (!name) return { ok: false, status: 502, error: "The AI model didn't return a usable name" };
  return { ok: true, name };
}
