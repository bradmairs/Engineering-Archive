import path from "node:path";
import { config, PHOTO_EXTENSIONS, VIDEO_EXTENSIONS } from "../config.js";
import { prisma } from "../db.js";
import { isGone, volumeOnline } from "../utils/volume.js";
import { tagDescribed } from "./autoTags.js";
import { sha1File } from "./checksum.js";
import { fileDocumentData } from "./fileIngest.js";
import { walk } from "./fsWalk.js";
import { generateThumbnail, ingestMediaFile, runAiAnalysis } from "./mediaIngest.js";
import { hasOwnText, readText } from "./documentText.js";
import { removePreview, removeThumbnail } from "./thumbnails.js";

export type ScanTarget = "MEDIA" | "FILES";

interface ScanStats {
  filesScanned: number;
  filesAdded: number;
  filesUpdated: number;
  filesRemoved: number;
  errors: { path: string; message: string }[];
}

const newStats = (): ScanStats => ({ filesScanned: 0, filesAdded: 0, filesUpdated: 0, filesRemoved: 0, errors: [] });

/**
 * Refuses to scan a volume that looks unmounted while the archive has files
 * on it. Without this, one scan during a NAS restart saw "no files" and
 * deleted every record, with its tags, asset links and reviews.
 */
async function requireVolume(root: string, label: string, known: number) {
  if (known > 0 && !(await volumeOnline(root))) {
    throw new Error(
      `The ${label} folder is empty or can't be read, but the archive has ${known} item(s) in it. Is the NAS connected? Nothing was changed.`,
    );
  }
}

const MASS_REMOVAL_MIN = 20;

export class MassRemoval extends Error {}

/** Losing most of the archive in one scan is far more often a storage problem than a clear-out, so it needs a person to say so. */
function checkRemovals(missing: number, known: number, allowed: boolean) {
  if (allowed || missing < MASS_REMOVAL_MIN || missing <= known / 2) return;
  throw new MassRemoval(
    `${missing} of the ${known} items in the archive are no longer on the storage volume. New files were added, but nothing was removed in case the NAS is only partly connected.`,
  );
}

/** Known paths the walk didn't see, narrowed to those whose file has definitely gone (not just unreadable, nor added mid-scan). */
async function findGone<T extends { relPath: string }>(root: string, rows: T[], seen: Set<string>): Promise<T[]> {
  const gone: T[] = [];
  for (const row of rows) {
    if (!seen.has(row.relPath) && (await isGone(path.join(root, row.relPath)))) gone.push(row);
  }
  return gone;
}

/** Of the rows with the same content as a new file, the one whose own file has gone: that file was moved or renamed. */
async function findMoved<T extends { relPath: string }>(root: string, sameContent: T[]): Promise<T | undefined> {
  for (const row of sameContent) if (await isGone(path.join(root, row.relPath))) return row;
  return undefined;
}

async function inBatches<T>(items: T[], run: (batch: T[]) => Promise<unknown>) {
  for (let i = 0; i < items.length; i += 500) await run(items.slice(i, i + 500));
}

async function saveProgress(scanRunId: string, stats: ScanStats) {
  if (stats.filesScanned % 25 !== 0) return;
  await prisma.scanRun.update({
    where: { id: scanRunId },
    data: { filesScanned: stats.filesScanned, filesAdded: stats.filesAdded, filesUpdated: stats.filesUpdated },
  });
}

// Items whose missing thumbnail was already retried since the server started: a damaged photo shouldn't be re-tried every hour.
const thumbnailRetried = new Set<string>();

/** Whether an item has a thumbnail and its file is really there. Before 2.4.3 deleting one photo could take another's. */
async function thumbnailOnDisk(relPath: string | null): Promise<boolean> {
  if (!relPath) return false;
  // Only a file that has definitely gone is remade; any other error is left for the next scan.
  return !(await isGone(path.join(config.thumbnailDir, relPath)));
}

export async function scanMedia(scanRunId: string, allowMassRemoval = false): Promise<ScanStats> {
  const stats = newStats();
  const seenRelPaths = new Set<string>();

  const rows = await prisma.mediaItem.findMany({
    select: { id: true, relPath: true, kind: true, fileSize: true, modifiedAt: true, thumbnailPath: true, durationSec: true, aiAnalyzedAt: true },
  });
  await requireVolume(config.mediaRoot, "media", rows.length);
  await tagDescribed();
  const known = new Map(rows.map((r) => [r.relPath, r]));
  // Before 2.4.3 a photo and a video with the same name shared one thumbnail; those get their own again.
  const thumbnailUses = new Map<string, number>();
  for (const { thumbnailPath: t } of rows) if (t) thumbnailUses.set(t, (thumbnailUses.get(t) ?? 0) + 1);

  for await (const file of walk(config.mediaRoot)) {
    const ext = path.extname(file.relPath).toLowerCase();
    const kind = PHOTO_EXTENSIONS.has(ext) ? "PHOTO" : VIDEO_EXTENSIONS.has(ext) ? "VIDEO" : null;
    if (!kind) continue;

    stats.filesScanned++;
    seenRelPaths.add(file.relPath);

    try {
      const existing = known.get(file.relPath);
      if (existing && existing.modifiedAt.getTime() === file.stat.mtime.getTime() && existing.fileSize === file.stat.size) {
        const shared = !!existing.thumbnailPath && (thumbnailUses.get(existing.thumbnailPath) ?? 0) > 1;
        if (shared || (!thumbnailRetried.has(existing.id) && !(await thumbnailOnDisk(existing.thumbnailPath)))) {
          thumbnailRetried.add(existing.id);
          const thumbnailPath = await generateThumbnail(kind, file.absPath, existing.durationSec);
          if (thumbnailPath) await prisma.mediaItem.update({ where: { id: existing.id }, data: { thumbnailPath } });
        }
        // Unchanged — skip full re-extraction, but retry AI analysis if a
        // previous attempt never completed (e.g. Ollama was briefly down).
        if (config.aiVisionEnabled && !existing.aiAnalyzedAt) {
          const item = await prisma.mediaItem.findUnique({ where: { id: existing.id }, include: { asset: { select: { name: true } } } });
          if (item) await runAiAnalysis(item);
        }
        continue;
      }

      const checksum = await sha1File(file.absPath);
      if (!existing && file.stat.size > 0) {
        const moved = await findMoved(
          config.mediaRoot,
          await prisma.mediaItem.findMany({ where: { checksum, fileSize: file.stat.size }, select: { id: true, relPath: true } }),
        );
        if (moved) {
          await prisma.mediaItem.update({
            where: { id: moved.id },
            data: { relPath: file.relPath, fileName: path.basename(file.relPath), modifiedAt: file.stat.mtime },
          });
          stats.filesUpdated++;
          continue;
        }
      }

      await ingestMediaFile({
        absPath: file.absPath,
        relPath: file.relPath,
        kind,
        fileSize: file.stat.size,
        modifiedAt: file.stat.mtime,
        checksum,
      });
      if (existing) stats.filesUpdated++;
      else stats.filesAdded++;
    } catch (err) {
      stats.errors.push({ path: file.relPath, message: String(err) });
    }

    await saveProgress(scanRunId, stats);
  }

  // Checked again: a share that dropped partway through the walk makes everything after it look deleted.
  await requireVolume(config.mediaRoot, "media", rows.length);
  const all = await prisma.mediaItem.findMany({ select: { id: true, relPath: true, thumbnailPath: true } });
  const missing = await findGone(config.mediaRoot, all, seenRelPaths);
  checkRemovals(missing.length, all.length, allowMassRemoval);
  await inBatches(missing, (batch) => prisma.mediaItem.deleteMany({ where: { id: { in: batch.map((m) => m.id) } } }));
  for (const m of missing) {
    await removeThumbnail(m.thumbnailPath);
    await removePreview(m.id);
  }
  stats.filesRemoved = missing.length;

  return stats;
}

export async function scanFiles(scanRunId: string, allowMassRemoval = false): Promise<ScanStats> {
  const stats = newStats();
  const seenRelPaths = new Set<string>();

  const rows = await prisma.fileDocument.findMany({
    select: { id: true, relPath: true, fileSize: true, modifiedAt: true, category: true, assetId: true, ocrRanAt: true, textCheckedAt: true },
  });
  await requireVolume(config.filesRoot, "files", rows.length);
  const known = new Map(rows.map((r) => [r.relPath, r]));

  for await (const file of walk(config.filesRoot)) {
    const ext = path.extname(file.relPath).toLowerCase();
    // Photos/videos living in the files volume are left alone here; the media
    // scanner owns that volume. Everything else counts as a "document".
    if (PHOTO_EXTENSIONS.has(ext) || VIDEO_EXTENSIONS.has(ext)) continue;

    stats.filesScanned++;
    seenRelPaths.add(file.relPath);

    try {
      const existing = known.get(file.relPath);
      if (existing && existing.modifiedAt.getTime() === file.stat.mtime.getTime() && existing.fileSize === file.stat.size) {
        // Unchanged — skip full re-extraction, but read its text if that hasn't
        // happened yet (added before 2.8.0, or OCR was just turned on).
        if ((!existing.textCheckedAt && hasOwnText(ext)) || (config.ocrEnabled && !existing.ocrRanAt)) {
          const { ocrText, ...checked } = await readText(file.absPath, ext);
          // Text from an earlier OCR is kept when there's nothing better.
          await prisma.fileDocument.update({ where: { id: existing.id }, data: { ...checked, ...(ocrText ? { ocrText } : {}) } });
        }
        continue;
      }

      if (!existing && file.stat.size > 0) {
        const checksum = await sha1File(file.absPath);
        const moved = await findMoved(
          config.filesRoot,
          await prisma.fileDocument.findMany({ where: { checksum, fileSize: file.stat.size }, select: { id: true, relPath: true } }),
        );
        if (moved) {
          await prisma.fileDocument.update({
            where: { id: moved.id },
            data: { relPath: file.relPath, fileName: path.basename(file.relPath), modifiedAt: file.stat.mtime },
          });
          stats.filesUpdated++;
          continue;
        }
      }

      const data = await fileDocumentData(file.absPath, file.relPath, file.stat);

      if (existing) {
        // Keep a type and asset someone already chose/confirmed; the guesses
        // from the extension and folder only fill them in when empty.
        await prisma.fileDocument.update({
          where: { id: existing.id },
          data: { ...data, category: existing.category ?? data.category, assetId: existing.assetId ?? data.assetId },
        });
        stats.filesUpdated++;
      } else {
        // Upsert: an upload can be indexing this same new file right now.
        await prisma.fileDocument.upsert({ where: { relPath: file.relPath }, create: { relPath: file.relPath, ...data }, update: {} });
        stats.filesAdded++;
      }
    } catch (err) {
      stats.errors.push({ path: file.relPath, message: String(err) });
    }

    await saveProgress(scanRunId, stats);
  }

  await requireVolume(config.filesRoot, "files", rows.length);
  const all = await prisma.fileDocument.findMany({ select: { id: true, relPath: true } });
  const missing = await findGone(config.filesRoot, all, seenRelPaths);
  checkRemovals(missing.length, all.length, allowMassRemoval);
  await inBatches(missing, (batch) => prisma.fileDocument.deleteMany({ where: { id: { in: batch.map((f) => f.id) } } }));
  stats.filesRemoved = missing.length;

  return stats;
}

async function executeScan(runId: string, target: ScanTarget, allowMassRemoval: boolean) {
  try {
    const stats = target === "MEDIA" ? await scanMedia(runId, allowMassRemoval) : await scanFiles(runId, allowMassRemoval);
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
    await prisma.scanRun
      .update({
        where: { id: runId },
        data: {
          status: "FAILED",
          finishedAt: new Date(),
          errors: JSON.stringify([
            {
              path: "",
              message: err instanceof Error ? err.message : String(err),
              ...(err instanceof MassRemoval ? { code: "MASS_REMOVAL" } : {}),
            },
          ]),
        },
      })
      .catch(() => undefined); // e.g. the database itself is the problem; never an unhandled rejection
  }
}

let scanning = false;
let scanInFlight: Promise<void> = Promise.resolve();

/** Creates a ScanRun and kicks off the walk in the background; returns immediately with the run id. */
export async function startScan(target: ScanTarget, { allowMassRemoval = false } = {}): Promise<string> {
  // Claimed before the first await, so two requests at once can't both start one.
  if (scanning) throw new Error("A scan is already in progress");
  scanning = true;
  try {
    const run = await prisma.scanRun.create({ data: { target, status: "RUNNING" } });
    scanInFlight = executeScan(run.id, target, allowMassRemoval).finally(() => {
      scanning = false;
    });
    return run.id;
  } catch (err) {
    scanning = false;
    throw err;
  }
}

/** Resolves once the scan that's running now (if any) has finished. */
export const scanFinished = () => scanInFlight;

/** Scans that were running when the server last stopped can't finish; without this they show as running for ever. */
export async function failInterruptedScans(): Promise<number> {
  const { count } = await prisma.scanRun.updateMany({
    where: { status: "RUNNING" },
    data: {
      status: "FAILED",
      finishedAt: new Date(),
      errors: JSON.stringify([{ path: "", message: "Interrupted by a server restart. The next scan picks up where it left off." }]),
    },
  });
  return count;
}
