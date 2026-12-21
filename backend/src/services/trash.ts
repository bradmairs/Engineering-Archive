import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { HttpError } from "../utils/httpError.js";
import { volumeOnline } from "../utils/volume.js";
import { removeDrawingPages } from "./drawingPages.js";
import { removePreview, removeThumbnail } from "./thumbnails.js";

/**
 * Deletes a file from a storage volume. Already gone is fine; "can't tell"
 * (volume offline, no permission) throws, because dropping the record while
 * the file is still there makes the next scan bring it back as a new item.
 */
export async function deleteFromVolume(root: string, relPath: string): Promise<void> {
  try {
    await fs.unlink(path.join(root, relPath));
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code !== "ENOENT") throw new HttpError(500, `Couldn't delete the file: ${e.message}`);
    if (!(await volumeOnline(root))) {
      throw new HttpError(503, "The storage volume looks offline, so nothing was deleted. Try again once the NAS is connected.");
    }
  }
}

/** Actually removes a soft-deleted media item's row + its files on disk. */
export async function purgeMediaItem(item: { id: string; relPath: string; thumbnailPath: string | null }) {
  await deleteFromVolume(config.mediaRoot, item.relPath);
  await prisma.mediaItem.delete({ where: { id: item.id } });
  await removeThumbnail(item.thumbnailPath);
  await removePreview(item.id);
}

/** Actually removes a soft-deleted asset's row + its saved report PDFs on disk. */
export async function purgeAsset(assetId: string) {
  const asset = await prisma.asset.findUnique({ where: { id: assetId }, include: { siteVisitReports: true } });
  if (!asset) return;
  await prisma.asset.delete({ where: { id: assetId } });
  for (const report of asset.siteVisitReports) {
    await fs.unlink(path.join(config.reportsDir, report.fileName)).catch(() => undefined);
  }
}

/** Actually removes a trashed file: from the files volume, then the archive. */
export async function purgeFile(item: { id: string; relPath: string }) {
  await deleteFromVolume(config.filesRoot, item.relPath);
  await prisma.fileDocument.updateMany({ where: { revisionOfId: item.id }, data: { revisionOfId: null } });
  await prisma.fileDocument.delete({ where: { id: item.id } });
  await removeDrawingPages(item.id);
}

/** Purges everything in the trash matching `deletedAt`, counting per-item failures so one bad row doesn't leave the rest behind. */
async function purgeWhere(deletedAt: { lt: Date } | { not: null }) {
  let mediaPurged = 0;
  let assetsPurged = 0;
  let filesPurged = 0;
  let failed = 0;

  const media = await prisma.mediaItem.findMany({
    where: { deletedAt },
    select: { id: true, relPath: true, thumbnailPath: true },
  });
  for (const item of media) {
    try {
      await purgeMediaItem(item);
      mediaPurged++;
    } catch {
      failed++;
    }
  }

  for (const file of await prisma.fileDocument.findMany({ where: { deletedAt }, select: { id: true, relPath: true } })) {
    try {
      await purgeFile(file);
      filesPurged++;
    } catch {
      failed++;
    }
  }

  const assets = await prisma.asset.findMany({ where: { deletedAt }, select: { id: true } });
  for (const asset of assets) {
    try {
      await purgeAsset(asset.id);
      assetsPurged++;
    } catch {
      failed++;
    }
  }

  return { mediaPurged, filesPurged, assetsPurged, failed };
}

/**
 * Hard-deletes anything that's been sitting in the trash longer than
 * `config.trashRetentionDays`. Run alongside the regular scan (see
 * server.ts); anything that fails stays in the trash for the next run.
 */
export function purgeExpiredTrash() {
  return purgeWhere({ lt: new Date(Date.now() - config.trashRetentionDays * 24 * 60 * 60 * 1000) });
}

/** Permanently removes everything currently in the trash, regardless of age. */
export function emptyTrash() {
  return purgeWhere({ not: null });
}
