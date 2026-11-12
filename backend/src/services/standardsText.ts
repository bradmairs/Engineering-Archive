import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import Tesseract from "tesseract.js";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { extractOcrText } from "./ocr.js";

function run(cmd: string, args: string[]): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const proc = spawn(cmd, args);
    const chunks: Buffer[] = [];
    proc.stdout.on("data", (d) => chunks.push(d));
    proc.on("error", () => resolve({ code: -1, out: "" }));
    proc.on("close", (code) => resolve({ code: code ?? -1, out: Buffer.concat(chunks).toString("utf8") }));
  });
}

/** Text of each page of a PDF via poppler's pdftotext (pages are separated by form feeds). */
async function pdfPages(absPath: string): Promise<string[]> {
  const { code, out } = await run("pdftotext", ["-layout", "-enc", "UTF-8", absPath, "-"]);
  if (code !== 0) return [];
  const pages = out.split("\f");
  if (pages.length && !pages[pages.length - 1].trim()) pages.pop();
  return pages;
}

/** OCR one PDF page (1-based) — used only for pages with no text layer. */
async function ocrPdfPage(absPath: string, page: number): Promise<string> {
  const dir = path.join(os.tmpdir(), `stdocr-${randomUUID()}`);
  await fs.mkdir(dir, { recursive: true });
  try {
    await run("pdftoppm", ["-png", "-r", "150", "-f", String(page), "-l", String(page), absPath, path.join(dir, "p")]);
    const file = (await fs.readdir(dir)).find((f) => f.endsWith(".png"));
    if (!file) return "";
    const {
      data: { text },
    } = await Tesseract.recognize(path.join(dir, file), "eng");
    return text.trim();
  } catch {
    return "";
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Extracts a standards document's text page by page into
 * StandardsDocumentPage rows, replacing any earlier extraction. PDFs use
 * their text layer; pages without one (scans) are OCR'd when OCR_ENABLED is
 * on, up to STANDARDS_OCR_MAX_PAGES per document. Plain-text files become a
 * single page; images are OCR'd. Never throws.
 */
export async function extractStandardsDocumentText(documentId: string): Promise<number> {
  const doc = await prisma.standardsDocument.findUnique({ where: { id: documentId } });
  if (!doc) return 0;
  const abs = path.join(config.standardsDocsDir, doc.storagePath);
  const ext = path.extname(doc.filename).toLowerCase();

  let pages: string[] = [];
  try {
    if (ext === ".pdf") {
      pages = await pdfPages(abs);
      if (config.ocrEnabled) {
        let ocrBudget = config.standardsOcrMaxPages;
        for (let i = 0; i < pages.length && ocrBudget > 0; i++) {
          if (pages[i].replace(/\s/g, "").length >= 40) continue;
          pages[i] = await ocrPdfPage(abs, i + 1);
          ocrBudget--;
        }
      }
    } else if (ext === ".txt" || ext === ".md" || ext === ".csv") {
      pages = [(await fs.readFile(abs, "utf8")).slice(0, 2_000_000)];
    } else {
      const text = await extractOcrText(abs, ext);
      if (text) pages = [text];
    }
  } catch {
    pages = [];
  }

  await prisma.$transaction([
    prisma.standardsDocumentPage.deleteMany({ where: { documentId } }),
    ...pages
      .map((text, i) => ({ text: text.trim(), page: i + 1 }))
      .filter((p) => p.text)
      .map((p) => prisma.standardsDocumentPage.create({ data: { documentId, page: p.page, text: p.text } })),
    prisma.standardsDocument.update({
      where: { id: documentId },
      data: { textExtractedAt: new Date(), pageCount: pages.length || null },
    }),
  ]);
  return pages.filter((p) => p.trim()).length;
}

let backfillRunning = false;

/** Extracts text for every document that hasn't been processed yet, one at a time, in the background. */
export async function backfillStandardsText(log?: { info: (msg: string) => void }): Promise<void> {
  if (backfillRunning) return;
  backfillRunning = true;
  try {
    const pending = await prisma.standardsDocument.findMany({
      where: { textExtractedAt: null },
      select: { id: true, filename: true },
    });
    for (const doc of pending) {
      const pages = await extractStandardsDocumentText(doc.id);
      log?.info(`Indexed text of standards document "${doc.filename}" (${pages} page(s) with text)`);
    }
  } finally {
    backfillRunning = false;
  }
}
