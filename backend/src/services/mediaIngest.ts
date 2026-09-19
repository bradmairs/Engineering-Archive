import path from "node:path";
import { analyzeMediaItem } from "./aiAnalysis.js";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { resolveAsset } from "./assetMatch.js";
import { sha1File } from "./checksum.js";
import { reverseGeocode } from "./geocode.js";
import { extractPhotoMetadata, extractVideoMetadata } from "./metadata.js";
import { generatePhotoThumbnail, generateVideoThumbnail } from "./thumbnails.js";

/**
 * Runs local vision-model analysis for a media item (see aiAnalysis.ts) and
 * persists the result. Best-effort: any failure (Ollama unreachable, model
 * missing, bad response) is swallowed so it never breaks ingestion — the
 * item just stays un-analyzed until a later scan retries it.
 */
export async function runAiAnalysis(item: {
  id: string;
  kind: string;
  relPath: string;
  thumbnailPath: string | null;
  capturedAt: Date | null;
  assetId: string | null;
  asset: { name: string } | null;
}) {
  if (!config.aiVisionEnabled || (item.kind !== "PHOTO" && item.kind !== "VIDEO")) return;
  // Videos have no image-file fallback below — the source file itself isn't
  // something the vision model can read, only the extracted frame thumbnail
  // is. Without a thumbnail there's nothing to analyze.
  if (item.kind === "VIDEO" && !item.thumbnailPath) return;
  try {
    const imagePath = item.thumbnailPath
      ? path.join(config.thumbnailDir, item.thumbnailPath)
      : path.join(config.mediaRoot, item.relPath);

    const candidates = item.assetId
      ? []
      : await prisma.asset.findMany({ where: { deletedAt: null }, select: { id: true, name: true, description: true } });

    const result = await analyzeMediaItem(
      imagePath,
      path.extname(item.relPath),
      item.capturedAt,
      item.asset?.name ?? null,
      candidates,
    );

    await prisma.mediaItem.update({
      where: { id: item.id },
      data: {
        aiDescription: result.description,
        aiSuggestedName: result.suggestedName,
        aiSuggestedAssetId: result.suggestedAssetId,
        aiAnalyzedAt: new Date(),
      },
    });
  } catch {
    // Leave aiAnalyzedAt null so a later scan retries this item.
  }
}

export interface IngestMediaFileOptions {
  absPath: string;
  relPath: string;
  kind: "PHOTO" | "VIDEO";
  fileSize: number;
  modifiedAt: Date;

  /** Trusted metadata supplied by the caller, taking precedence over what we extract ourselves. */
  overrideGpsLat?: number;
  overrideGpsLon?: number;
  overrideCapturedAt?: Date;

  /**
   * A validated asset id to assign directly, skipping GPS/folder-name
   * matching. Pass `null` explicitly to leave the item unassigned.
   */
  explicitAssetId?: string | null;
  /** When true alongside a resolved/explicit asset, skip the review flag. */
  markReviewed?: boolean;

  /** Identifies the item to an external system for idempotent re-ingestion. */
  externalSource?: string;
  externalId?: string;
}

/**
 * Extracts metadata, generates a thumbnail, resolves an asset and
 * creates/updates the MediaItem row for a photo or video already sitting at
 * `absPath` (relative to MEDIA_ROOT as `relPath`). Shared by the filesystem
 * scanner and the external ingest API so both stay behaviorally identical.
 */
export async function ingestMediaFile(opts: IngestMediaFileOptions) {
  const meta =
    opts.kind === "PHOTO"
      ? await extractPhotoMetadata(opts.absPath)
      : await extractVideoMetadata(opts.absPath);

  const gpsLat = opts.overrideGpsLat ?? meta.gpsLat;
  const gpsLon = opts.overrideGpsLon ?? meta.gpsLon;
  const capturedAt = opts.overrideCapturedAt ?? meta.capturedAt;

  const thumbnailPath =
    opts.kind === "PHOTO"
      ? await generatePhotoThumbnail(opts.absPath, opts.relPath)
      : await generateVideoThumbnail(opts.absPath, opts.relPath, meta.durationSec, meta.rotationDegrees);

  let locationName: string | null = null;
  let address: string | null = null;
  if (gpsLat !== undefined && gpsLon !== undefined) {
    const geo = await reverseGeocode(gpsLat, gpsLon);
    locationName = geo?.locationName ?? null;
    address = geo?.address ?? null;
  }

  let assetId: string | null;
  let needsReview: boolean;
  if (opts.explicitAssetId !== undefined) {
    assetId = opts.explicitAssetId;
    needsReview = assetId ? !opts.markReviewed : true;
  } else {
    assetId = await resolveAsset(opts.relPath, gpsLat, gpsLon);
    needsReview = true;
  }

  const checksum = await sha1File(opts.absPath).catch(() => undefined);

  const data = {
    fileName: path.basename(opts.relPath),
    kind: opts.kind,
    mimeType: null,
    fileSize: opts.fileSize,
    checksum,
    capturedAt,
    modifiedAt: opts.modifiedAt,
    width: meta.width,
    height: meta.height,
    durationSec: meta.durationSec,
    cameraMake: meta.cameraMake,
    cameraModel: meta.cameraModel,
    lensModel: meta.lensModel,
    gpsLat,
    gpsLon,
    gpsAltitude: meta.gpsAltitude,
    locationName,
    address,
    thumbnailPath,
    rawMetadata: meta.raw ? JSON.stringify(meta.raw) : null,
    assetId: assetId ?? undefined,
    needsReview,
    externalSource: opts.externalSource,
    externalId: opts.externalId,
  };

  const existing =
    opts.externalSource && opts.externalId
      ? await prisma.mediaItem.findUnique({
          where: {
            externalSource_externalId: {
              externalSource: opts.externalSource,
              externalId: opts.externalId,
            },
          },
        })
      : await prisma.mediaItem.findUnique({ where: { relPath: opts.relPath } });

  const saved = existing
    ? await prisma.mediaItem.update({ where: { id: existing.id }, data, include: { asset: true } })
    : await prisma.mediaItem.create({ data: { relPath: opts.relPath, ...data }, include: { asset: true } });

  // Awaited (not fire-and-forget) so calls stay sequential — Ollama only
  // runs one inference at a time per model anyway, and the scanner already
  // processes files one by one in the background, so this just adds a
  // fraction of a second per new photo rather than a burst of concurrent
  // requests. Runs only for items not yet analyzed.
  if (!saved.aiAnalyzedAt) {
    await runAiAnalysis(saved);
    return prisma.mediaItem.findUniqueOrThrow({ where: { id: saved.id }, include: { asset: true } });
  }

  return saved;
}
