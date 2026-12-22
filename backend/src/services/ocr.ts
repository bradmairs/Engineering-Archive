import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import Tesseract from "tesseract.js";
import { config } from "../config.js";
import { PHOTO_EXTENSIONS } from "../config.js";

const CACHE_PATH = path.join(config.dataDir, "ocr-cache");

// The @tesseract.js-data/eng package bundles the exact trained-data file
// tesseract.js would otherwise fetch from jsdelivr on first use — pointing
// langPath at it directly means OCR works with no outbound internet access
// at all, consistent with this app's other offline-friendly fallbacks (see
// geocode.ts). `gzip: true` matches the package's .gz files. Resolved lazily
// (not at module load) so importing this file — e.g. because routes/files.ts
// needs extractOcrText — never pays this cost when OCR_ENABLED is off.
let langPath: string | undefined;
function getLangPath(): string {
  langPath ??= path.join(
    path.dirname(fileURLToPath(import.meta.resolve("@tesseract.js-data/eng/package.json"))),
    "4.0.0_best_int",
  );
  return langPath;
}

async function ocrImage(imagePath: string): Promise<string> {
  const {
    data: { text },
  } = await Tesseract.recognize(imagePath, "eng", { cachePath: CACHE_PATH, langPath: getLangPath(), gzip: true });
  return text.trim();
}

/** Rasterizes the first `maxPages` pages of a PDF to JPEGs via `pdftoppm` (poppler-utils), into `tmpDir`. */
function pdfToImages(pdfPath: string, maxPages: number, tmpDir: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const prefix = path.join(tmpDir, "page");

    fs.mkdir(tmpDir, { recursive: true })
      .then(() => {
        const proc = spawn("pdftoppm", ["-jpeg", "-r", "150", "-f", "1", "-l", String(maxPages), pdfPath, prefix], {
          stdio: "ignore",
          timeout: 120_000,
        });
        proc.on("error", reject); // pdftoppm not installed
        proc.on("close", async (code) => {
          if (code !== 0) {
            reject(new Error(`pdftoppm exited with code ${code}`));
            return;
          }
          const files = await fs.readdir(tmpDir).catch(() => []);
          resolve(
            files
              .filter((f) => f.startsWith("page") && f.endsWith(".jpg"))
              .sort()
              .map((f) => path.join(tmpDir, f)),
          );
        });
      })
      .catch(reject);
  });
}

/**
 * Best-effort OCR of a document, returning its extracted text or null if
 * the file type isn't supported (or extraction fails for any reason —
 * never throws). Images are read directly; PDFs are rasterized to page
 * images first via `pdftoppm`, capped at OCR_MAX_PDF_PAGES pages since a
 * long spec document isn't worth minutes of processing just to make it
 * turn up in search.
 */
export async function extractOcrText(absPath: string, ext: string): Promise<string | null> {
  if (!config.ocrEnabled) return null;

  try {
    if (PHOTO_EXTENSIONS.has(ext)) {
      const text = await ocrImage(absPath);
      return text || null;
    }

    if (ext === ".pdf") {
      const tmpDir = path.join(os.tmpdir(), `ocr-${randomUUID()}`);
      try {
        const texts: string[] = [];
        for (const imagePath of await pdfToImages(absPath, config.ocrMaxPdfPages, tmpDir)) {
          texts.push(await ocrImage(imagePath));
        }
        return texts.join("\n\n").trim() || null;
      } finally {
        await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
      }
    }

    return null; // unsupported type (.docx, .xlsx, etc.) — not attempted
  } catch {
    return null;
  }
}
