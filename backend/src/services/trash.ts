import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { prisma } from "../db.js";

/** Actually removes a soft-deleted media item's row + its files on disk. */
export async function purgeMediaItem(item: { id: string; relPath: string; thumbnailPath: string | null }) {
  await fs.unlink(path.join(config.mediaRoot, item.relPath)).catch(() => undefined);
  if (item.thumbnailPath) {
    await fs.unlink(path.join(config.thumbnailDir, item.thumbnailPath)).catch(() => undefined);
  }
  await prisma.mediaItem.delete({ where: { id: item.id } });
}

/** Actually removes a trashed file document: the file on the files volume, its preview, and its row. */
export async function purgeFileDocument(item: { id: string; relPath: string; thumbnailPath: string | null }) {
  try {
    await fs.unlink(path.join(config.filesRoot, item.relPath));
  } catch (err) {
    // Already gone is fine; anything else (permissions, NAS offline) must not
    // drop the row while the file is still there.
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  if (item.thumbnailPath) {
    await fs.unlink(path.join(config.thumbnailDir, item.thumbnailPath)).catch(() => undefined);
  }
  await prisma.fileDocument.updateMany({ where: { revisionOfId: item.id }, data: { revisionOfId: null } });
  await prisma.fileDocument.delete({ where: { id: item.id } });
}

/** Actually removes a soft-deleted asset's row + its saved report PDFs on disk. */
export async function purgeAsset(assetId: string) {
  const asset = await prisma.asset.findUnique({ where: { id: assetId }, include: { siteVisitReports: true } });
  if (!asset) return;
  for (const report of asset.siteVisitReports) {
    await fs.unlink(path.join(config.reportsDir, report.fileName)).catch(() => undefined);
  }
  await prisma.asset.delete({ where: { id: assetId } });
}

/**
 * Hard-deletes anything that's been sitting in the trash longer than
 * `config.trashRetentionDays`. Run alongside the regular scan (see
 * server.ts) — best-effort, never throws, so a bad row doesn't block a scan.
 */
export async function purgeExpiredTrash(): Promise<{ mediaPurged: number; assetsPurged: number; filesPurged: number }> {
  const cutoff = new Date(Date.now() - config.trashRetentionDays * 24 * 60 * 60 * 1000);

  const expiredMedia = await prisma.mediaItem.findMany({
    where: { deletedAt: { lt: cutoff } },
    select: { id: true, relPath: true, thumbnailPath: true },
  });
  for (const item of expiredMedia) {
    await purgeMediaItem(item).catch(() => undefined);
  }

  const expiredAssets = await prisma.asset.findMany({
    where: { deletedAt: { lt: cutoff } },
    select: { id: true },
  });
  for (const asset of expiredAssets) {
    await purgeAsset(asset.id).catch(() => undefined);
  }

  const expiredFiles = await prisma.fileDocument.findMany({
    where: { deletedAt: { lt: cutoff } },
    select: { id: true, relPath: true, thumbnailPath: true },
  });
  for (const item of expiredFiles) {
    await purgeFileDocument(item).catch(() => undefined);
  }

  return { mediaPurged: expiredMedia.length, assetsPurged: expiredAssets.length, filesPurged: expiredFiles.length };
}

/**
 * Permanently removes everything currently in the trash, regardless of age.
 * Per-item failures are counted rather than aborting, so one bad row doesn't
 * leave the rest behind.
 */
export async function emptyTrash(): Promise<{
  mediaPurged: number;
  assetsPurged: number;
  filesPurged: number;
  failed: number;
}> {
  let mediaPurged = 0;
  let assetsPurged = 0;
  let filesPurged = 0;
  let failed = 0;

  const media = await prisma.mediaItem.findMany({
    where: { deletedAt: { not: null } },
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

  const assets = await prisma.asset.findMany({ where: { deletedAt: { not: null } }, select: { id: true } });
  for (const asset of assets) {
    try {
      await purgeAsset(asset.id);
      assetsPurged++;
    } catch {
      failed++;
    }
  }

  const files = await prisma.fileDocument.findMany({
    where: { deletedAt: { not: null } },
    select: { id: true, relPath: true, thumbnailPath: true },
  });
  for (const item of files) {
    try {
      await purgeFileDocument(item);
      filesPurged++;
    } catch {
      failed++;
    }
  }

  return { mediaPurged, assetsPurged, filesPurged, failed };
}
