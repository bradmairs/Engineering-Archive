import path from "node:path";
import { prisma } from "../db.js";
import { resolveAsset } from "./assetMatch.js";
import { sha1File } from "./checksum.js";
import { reverseGeocode } from "./geocode.js";
import { extractPhotoMetadata, extractVideoMetadata } from "./metadata.js";
import { generatePhotoThumbnail, generateVideoThumbnail } from "./thumbnails.js";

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
      : await generateVideoThumbnail(opts.absPath, opts.relPath);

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

  if (existing) {
    return prisma.mediaItem.update({ where: { id: existing.id }, data, include: { asset: true } });
  }
  return prisma.mediaItem.create({
    data: { relPath: opts.relPath, ...data },
    include: { asset: true },
  });
}
