import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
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

async function ocrImage(imagePath: string | Buffer): Promise<string> {
  const {
    data: { text },
  } = await Tesseract.recognize(imagePath, "eng", { cachePath: CACHE_PATH, langPath: getLangPath(), gzip: true });
  return text.trim();
}

/** Rasterizes the first `maxPages` pages of a PDF to JPEGs via `pdftoppm` (poppler-utils), in a scratch temp dir. */
function pdfToImages(pdfPath: string, maxPages: number): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const tmpDir = path.join(os.tmpdir(), `ocr-${randomUUID()}`);
    const prefix = path.join(tmpDir, "page");

    fs.mkdir(tmpDir, { recursive: true })
      .then(() => {
        const proc = spawn("pdftoppm", ["-jpeg", "-r", "150", "-f", "1", "-l", String(maxPages), pdfPath, prefix]);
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
      // Normalise to an upright greyscale PNG first: tesseract can't read
      // every TIFF/HEIC variant directly, and phone scans are often rotated
      // via EXIF only.
      const png = await sharp(absPath, { failOn: "none" }).rotate().greyscale().png().toBuffer();
      const text = await ocrImage(png);
      return text || null;
    }

    if (ext === ".pdf") {
      const pageImages = await pdfToImages(absPath, config.ocrMaxPdfPages);
      const texts: string[] = [];
      for (const imagePath of pageImages) {
        texts.push(await ocrImage(imagePath));
      }
      // Best-effort cleanup of the scratch dir; a leftover temp file here
      // and there isn't worth failing the whole extraction over.
      if (pageImages.length) {
        await fs.rm(path.dirname(pageImages[0]), { recursive: true, force: true }).catch(() => undefined);
      }
      const combined = texts.join("\n\n").trim();
      return combined || null;
    }

    return null; // unsupported type (.docx, .xlsx, etc.) — not attempted
  } catch {
    return null;
  }
}
