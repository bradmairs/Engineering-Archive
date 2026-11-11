import path from "node:path";
import { config, PHOTO_EXTENSIONS, VIDEO_EXTENSIONS } from "../config.js";
import { prisma } from "../db.js";
import { findAssetByFolderName } from "./assetMatch.js";
import { sha1File } from "./checksum.js";
import { walk } from "./fsWalk.js";
import { ingestMediaFile, runAiAnalysis } from "./mediaIngest.js";
import { extractOcrText } from "./ocr.js";

const CATEGORY_BY_EXT: Record<string, string> = {
  ".dwg": "drawing",
  ".dxf": "drawing",
  ".pdf": "document",
  ".doc": "document",
  ".docx": "document",
  ".txt": "document",
  ".rtf": "document",
  ".xls": "spreadsheet",
  ".xlsx": "spreadsheet",
  ".csv": "spreadsheet",
  ".xlsm": "spreadsheet",
};

/**
 * Image formats treated as scanned documents when they live in the files
 * volume (e.g. a scanned drawing saved as TIFF/PNG). They're catalogued as
 * files of type "scan" and OCR'd like PDFs. Only applies when the files and
 * media volumes are separate folders — otherwise the media scanner owns them.
 */
const SCAN_IMAGE_EXTENSIONS = new Set([".png", ".tif", ".tiff", ".jpg", ".jpeg", ".bmp", ".gif", ".webp"]);

function filesVolumeIsSeparate(): boolean {
  const files = path.resolve(config.filesRoot);
  const media = path.resolve(config.mediaRoot);
  const inside = (a: string, b: string) => a === b || a.startsWith(b + path.sep);
  return !inside(files, media) && !inside(media, files);
}

interface ScanStats {
  filesScanned: number;
  filesAdded: number;
  filesUpdated: number;
  filesRemoved: number;
  errors: { path: string; message: string }[];
}

export async function scanMedia(scanRunId: string): Promise<ScanStats> {
  const stats: ScanStats = { filesScanned: 0, filesAdded: 0, filesUpdated: 0, filesRemoved: 0, errors: [] };
  const seenRelPaths = new Set<string>();

  for await (const file of walk(config.mediaRoot)) {
    const ext = path.extname(file.relPath).toLowerCase();
    const kind = PHOTO_EXTENSIONS.has(ext) ? "PHOTO" : VIDEO_EXTENSIONS.has(ext) ? "VIDEO" : null;
    if (!kind) continue;

    stats.filesScanned++;
    seenRelPaths.add(file.relPath);

    try {
      const existing = await prisma.mediaItem.findUnique({
        where: { relPath: file.relPath },
        include: { asset: { select: { name: true } } },
      });
      if (existing && existing.modifiedAt.getTime() === file.stat.mtime.getTime() && existing.fileSize === file.stat.size) {
        // Unchanged — skip full re-extraction, but retry AI analysis if a
        // previous attempt never completed (e.g. Ollama was briefly down).
        if (config.aiVisionEnabled && !existing.aiAnalyzedAt) {
          await runAiAnalysis(existing);
        }
        continue;
      }

      await ingestMediaFile({
        absPath: file.absPath,
        relPath: file.relPath,
        kind: kind as "PHOTO" | "VIDEO",
        fileSize: file.stat.size,
        modifiedAt: file.stat.mtime,
      });
      if (existing) stats.filesUpdated++;
      else stats.filesAdded++;
    } catch (err) {
      stats.errors.push({ path: file.relPath, message: String(err) });
    }

    if (stats.filesScanned % 25 === 0) {
      await prisma.scanRun.update({
        where: { id: scanRunId },
        data: { filesScanned: stats.filesScanned, filesAdded: stats.filesAdded, filesUpdated: stats.filesUpdated },
      });
    }
  }

  const all = await prisma.mediaItem.findMany({ select: { id: true, relPath: true } });
  const missing = all.filter((m) => !seenRelPaths.has(m.relPath));
  if (missing.length) {
    await prisma.mediaItem.deleteMany({ where: { id: { in: missing.map((m) => m.id) } } });
    stats.filesRemoved = missing.length;
  }

  return stats;
}

export async function scanFiles(scanRunId: string): Promise<ScanStats> {
  const stats: ScanStats = { filesScanned: 0, filesAdded: 0, filesUpdated: 0, filesRemoved: 0, errors: [] };
  const seenRelPaths = new Set<string>();

  const separateVolumes = filesVolumeIsSeparate();
  for await (const file of walk(config.filesRoot)) {
    const ext = path.extname(file.relPath).toLowerCase();
    // Videos are always left to the media scanner. Images are catalogued as
    // scans only when the files volume is its own folder (see above).
    if (VIDEO_EXTENSIONS.has(ext)) continue;
    const isScanImage = SCAN_IMAGE_EXTENSIONS.has(ext) && separateVolumes;
    if (PHOTO_EXTENSIONS.has(ext) && !isScanImage) continue;

    stats.filesScanned++;
    seenRelPaths.add(file.relPath);

    try {
      const existing = await prisma.fileDocument.findUnique({ where: { relPath: file.relPath } });
      if (existing && existing.modifiedAt.getTime() === file.stat.mtime.getTime() && existing.fileSize === file.stat.size) {
        // Unchanged — skip full re-extraction, but retry OCR if a previous
        // attempt never completed (e.g. OCR was just enabled).
        if (config.ocrEnabled && !existing.ocrRanAt) {
          const text = await extractOcrText(file.absPath, ext);
          await prisma.fileDocument.update({ where: { id: existing.id }, data: { ocrText: text, ocrRanAt: new Date() } });
        }
        continue;
      }

      const assetId = await findAssetByFolderName(file.relPath);
      const checksum = await sha1File(file.absPath).catch(() => undefined);
      const ocrText = await extractOcrText(file.absPath, ext);

      const data = {
        fileName: path.basename(file.relPath),
        fileSize: file.stat.size,
        checksum,
        mimeType: null,
        category: CATEGORY_BY_EXT[ext] ?? (SCAN_IMAGE_EXTENSIONS.has(ext) ? "scan" : "other"),
        modifiedAt: file.stat.mtime,
        assetId: assetId ?? undefined,
        ocrText,
        ocrRanAt: config.ocrEnabled ? new Date() : undefined,
      };

      if (existing) {
        // Keep a type someone already chose/confirmed; the extension-based
        // guess only fills it in when it's empty.
        const { category, ...rest } = data;
        // The file changed, so any cached preview is stale.
        await prisma.fileDocument.update({
          where: { id: existing.id },
          data: { ...rest, category: existing.category ?? category, thumbnailPath: null, thumbnailTriedAt: null },
        });
        stats.filesUpdated++;
      } else {
        await prisma.fileDocument.create({ data: { relPath: file.relPath, ...data } });
        stats.filesAdded++;
      }
    } catch (err) {
      stats.errors.push({ path: file.relPath, message: String(err) });
    }

    if (stats.filesScanned % 25 === 0) {
      await prisma.scanRun.update({
        where: { id: scanRunId },
        data: { filesScanned: stats.filesScanned, filesAdded: stats.filesAdded, filesUpdated: stats.filesUpdated },
      });
    }
  }

  const all = await prisma.fileDocument.findMany({ select: { id: true, relPath: true } });
  const missing = all.filter((f) => !seenRelPaths.has(f.relPath));
  if (missing.length) {
    await prisma.fileDocument.deleteMany({ where: { id: { in: missing.map((f) => f.id) } } });
    stats.filesRemoved = missing.length;
  }

  return stats;
}

async function executeScan(runId: string, target: "MEDIA" | "FILES") {
  try {
    const stats = target === "MEDIA" ? await scanMedia(runId) : await scanFiles(runId);
    await prisma.scanRun.update({
      where: { id: runId },
      data: {
        status: "SUCCEEDED",
        finishedAt: new Date(),
        filesScanned: stats.filesScanned,
        filesAdded: stats.filesAdded,
        filesUpdated: stats.filesUpdated,
        filesRemoved: stats.filesRemoved,
        errors: stats.errors.length ? JSON.stringify(stats.errors) : null,
      },
    });
  } catch (err) {
    await prisma.scanRun.update({
      where: { id: runId },
      data: { status: "FAILED", finishedAt: new Date(), errors: JSON.stringify([{ path: "", message: String(err) }]) },
    });
  }
}

let scanInFlight: Promise<void> | null = null;

/** Creates a ScanRun and kicks off the walk in the background; returns immediately with the run id. */
export async function startScan(target: "MEDIA" | "FILES"): Promise<string> {
  if (scanInFlight) {
    throw new Error("A scan is already in progress");
  }
  const run = await prisma.scanRun.create({ data: { target, status: "RUNNING" } });
  scanInFlight = executeScan(run.id, target).finally(() => {
    scanInFlight = null;
  });
  return run.id;
}
