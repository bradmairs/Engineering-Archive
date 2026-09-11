import path from "node:path";
import { config, PHOTO_EXTENSIONS, VIDEO_EXTENSIONS } from "../config.js";
import { prisma } from "../db.js";
import { sha1File } from "./checksum.js";
import { walk } from "./fsWalk.js";
import { haversineMeters } from "./geo.js";
import { reverseGeocode } from "./geocode.js";
import { extractPhotoMetadata, extractVideoMetadata } from "./metadata.js";
import { generatePhotoThumbnail, generateVideoThumbnail } from "./thumbnails.js";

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
};

interface ScanStats {
  filesScanned: number;
  filesAdded: number;
  filesUpdated: number;
  filesRemoved: number;
  errors: { path: string; message: string }[];
}

async function findNearestAsset(lat: number, lon: number) {
  const assets = await prisma.asset.findMany({
    where: { lat: { not: null }, lon: { not: null } },
    select: { id: true, lat: true, lon: true },
  });

  let best: { id: string; distance: number } | null = null;
  for (const asset of assets) {
    if (asset.lat === null || asset.lon === null) continue;
    const distance = haversineMeters(lat, lon, asset.lat, asset.lon);
    if (distance <= config.assetMatchRadiusMeters && (!best || distance < best.distance)) {
      best = { id: asset.id, distance };
    }
  }
  return best?.id ?? null;
}

async function findAssetByFolderName(relPath: string) {
  const segments = path.dirname(relPath).split("/").filter((s) => s && s !== ".");
  if (segments.length === 0) return null;

  // Try the most specific (deepest) folder first, then walk up.
  for (const segment of [...segments].reverse()) {
    const match = await prisma.asset.findFirst({
      where: { name: { equals: segment } },
    });
    if (match) return match.id;
  }
  return null;
}

async function resolveAsset(
  relPath: string,
  gpsLat?: number,
  gpsLon?: number,
): Promise<string | null> {
  if (gpsLat !== undefined && gpsLon !== undefined) {
    const byGps = await findNearestAsset(gpsLat, gpsLon);
    if (byGps) return byGps;
  }
  return findAssetByFolderName(relPath);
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
      const existing = await prisma.mediaItem.findUnique({ where: { relPath: file.relPath } });
      if (existing && existing.modifiedAt.getTime() === file.stat.mtime.getTime() && existing.fileSize === file.stat.size) {
        continue; // unchanged, skip re-processing
      }

      const meta = kind === "PHOTO"
        ? await extractPhotoMetadata(file.absPath)
        : await extractVideoMetadata(file.absPath);

      const thumbnailPath = kind === "PHOTO"
        ? await generatePhotoThumbnail(file.absPath, file.relPath)
        : await generateVideoThumbnail(file.absPath, file.relPath);

      let locationName: string | null = null;
      let address: string | null = null;
      if (meta.gpsLat !== undefined && meta.gpsLon !== undefined) {
        const geo = await reverseGeocode(meta.gpsLat, meta.gpsLon);
        locationName = geo?.locationName ?? null;
        address = geo?.address ?? null;
      }

      const assetId = await resolveAsset(file.relPath, meta.gpsLat, meta.gpsLon);
      const checksum = await sha1File(file.absPath).catch(() => undefined);

      const data = {
        fileName: path.basename(file.relPath),
        kind: kind as "PHOTO" | "VIDEO",
        mimeType: null,
        fileSize: file.stat.size,
        checksum,
        capturedAt: meta.capturedAt,
        modifiedAt: file.stat.mtime,
        width: meta.width,
        height: meta.height,
        durationSec: meta.durationSec,
        cameraMake: meta.cameraMake,
        cameraModel: meta.cameraModel,
        lensModel: meta.lensModel,
        gpsLat: meta.gpsLat,
        gpsLon: meta.gpsLon,
        gpsAltitude: meta.gpsAltitude,
        locationName,
        address,
        thumbnailPath,
        rawMetadata: meta.raw ? JSON.stringify(meta.raw) : null,
        assetId: assetId ?? undefined,
      };

      if (existing) {
        await prisma.mediaItem.update({ where: { id: existing.id }, data });
        stats.filesUpdated++;
      } else {
        await prisma.mediaItem.create({
          data: { relPath: file.relPath, needsReview: true, ...data },
        });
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

  for await (const file of walk(config.filesRoot)) {
    const ext = path.extname(file.relPath).toLowerCase();
    // Photos/videos living in the files volume are left alone here; the media
    // scanner owns that volume. Everything else counts as a "document".
    if (PHOTO_EXTENSIONS.has(ext) || VIDEO_EXTENSIONS.has(ext)) continue;

    stats.filesScanned++;
    seenRelPaths.add(file.relPath);

    try {
      const existing = await prisma.fileDocument.findUnique({ where: { relPath: file.relPath } });
      if (existing && existing.modifiedAt.getTime() === file.stat.mtime.getTime() && existing.fileSize === file.stat.size) {
        continue;
      }

      const assetId = await findAssetByFolderName(file.relPath);
      const checksum = await sha1File(file.absPath).catch(() => undefined);

      const data = {
        fileName: path.basename(file.relPath),
        fileSize: file.stat.size,
        checksum,
        mimeType: null,
        category: CATEGORY_BY_EXT[ext] ?? "other",
        modifiedAt: file.stat.mtime,
        assetId: assetId ?? undefined,
      };

      if (existing) {
        await prisma.fileDocument.update({ where: { id: existing.id }, data });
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
