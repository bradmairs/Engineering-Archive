import { open } from "node:fs/promises";
import { config } from "../config.js";
import { extractOfficeText, OFFICE_EXTENSIONS, pdfText } from "./fileNameSuggest.js";
import { extractOcrText } from "./ocr.js";

// Enough for a long specification; the whole of an enormous manual would only slow every search down.
const MAX_CHARS = 200_000;
const MAX_PDF_PAGES = 500;
// A scan often carries a stray word or two (a viewer's stamp); that isn't its text.
const MIN_PDF_CHARS = 20;

const PLAIN = new Set([".txt", ".csv", ".md", ".log"]);
/** Types whose own text can be read, without OCR. */
export const hasOwnText = (ext: string) => ext === ".pdf" || PLAIN.has(ext) || OFFICE_EXTENSIONS.has(ext);

async function plainText(absPath: string): Promise<string> {
  const file = await open(absPath, "r");
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(MAX_CHARS), 0, MAX_CHARS, 0);
    return buffer.toString("utf8", 0, bytesRead);
  } finally {
    await file.close();
  }
}

/** The text already inside a document (most CAD and office files have it), as one searchable line. Null when there's none. Never throws. */
export async function ownText(absPath: string, ext: string): Promise<string | null> {
  try {
    const raw =
      ext === ".pdf"
        ? await pdfText(absPath, MAX_PDF_PAGES)
        : OFFICE_EXTENSIONS.has(ext)
          ? await extractOfficeText(absPath, ext, MAX_CHARS)
          : PLAIN.has(ext)
            ? await plainText(absPath)
            : null;
    const text = raw?.replace(/[\s\0]+/g, " ").trim().slice(0, MAX_CHARS) ?? "";
    return text.length >= (ext === ".pdf" ? MIN_PDF_CHARS : 1) ? text : null;
  } catch {
    return null;
  }
}

/**
 * What to store about a document's text: its own if it has any, else OCR when
 * that's on. `ocrRanAt` stays empty while OCR is still worth trying (it was
 * off), so turning it on later picks up exactly the scans.
 */
export async function readText(absPath: string, ext: string) {
  const own = await ownText(absPath, ext);
  const now = new Date();
  if (own) return { ocrText: own, textCheckedAt: now, ocrRanAt: now };
  return { ocrText: await extractOcrText(absPath, ext), textCheckedAt: now, ocrRanAt: config.ocrEnabled ? now : null };
}

/** The words around a search match, for showing why something was found. */
export function snippet(text: string | null | undefined, q: string, around = 70): string | null {
  const at = text ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (!text || at < 0) return null;
  const from = Math.max(0, at - around);
  const to = Math.min(text.length, at + q.length + around);
  return `${from ? "…" : ""}${text.slice(from, to).trim()}${to < text.length ? "…" : ""}`;
}
