import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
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
    const proc = spawn(cmd, args);
    let out = "";
    proc.stdout.on("data", (d) => (out += d));
    proc.on("error", () => resolve(""));
    proc.on("close", () => resolve(out));
  });
}

async function firstPageImage(pdfPath: string): Promise<string | null> {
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
    const text = (await run("pdftotext", ["-l", "2", "-layout", abs, "-"])).replace(/\s+/g, " ").trim();
    if (text.length >= 60) {
      reply = await askOllama(`${PROMPT}\n\nDocument text (first pages):\n${text.slice(0, 3000)}`);
    } else {
      // Scanned PDF with no text layer — look at the first page instead.
      const image = await firstPageImage(abs);
      if (image) reply = await askOllama(PROMPT, [image]);
    }
  } else {
    return { ok: false, status: 422, error: `AI naming works for PDFs and images, not ${ext || "this file type"}` };
  }

  if (!reply) return { ok: false, status: 502, error: "The AI model didn't return a suggestion — try again" };
  const name = cleanSuggestedTitle(reply);
  if (!name) return { ok: false, status: 502, error: "The AI model didn't return a usable name" };
  return { ok: true, name };
}
