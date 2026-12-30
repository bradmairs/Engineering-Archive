import path from "node:path";
import { analyzeMediaItem } from "./aiAnalysis.js";
import { addAutoTags } from "./autoTags.js";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { resolveAsset } from "./assetMatch.js";
import { sha1File } from "./checksum.js";
import { reverseGeocode } from "./geocode.js";
import { extractPhotoMetadata, extractVideoMetadata } from "./metadata.js";
import { generatePhotoThumbnail, generateVideoThumbnail, removeThumbnail } from "./thumbnails.js";

// Background analysis stops for a while after a few failures in a row, so a
// scan of thousands of photos doesn't wait out a timeout on each one while
// Ollama is down. Skipped items stay un-analyzed and a later scan picks them up.
const AI_MAX_FAILURES = 3;
const AI_PAUSE_MS = 10 * 60_000;
let aiFailures = 0;
let aiPausedUntil = 0;

/**
 * Runs local vision-model analysis for a media item (see aiAnalysis.ts) and
 * persists the result. Best-effort: any failure (Ollama unreachable, model
 * missing, bad response) is swallowed so it never breaks ingestion — the
 * item just stays un-analyzed until a later scan retries it. Returns whether
 * it was analyzed. `manual` (someone pressed the button) ignores the pause.
 */
export async function runAiAnalysis(
  item: {
    id: string;
    kind: string;
    relPath: string;
    thumbnailPath: string | null;
    capturedAt: Date | null;
    assetId: string | null;
    asset: { name: string } | null;
  },
  { manual = false } = {},
): Promise<boolean> {
  if (!config.aiVisionEnabled || (item.kind !== "PHOTO" && item.kind !== "VIDEO")) return false;
  // Videos have no image-file fallback below — the source file itself isn't
  // something the vision model can read, only the extracted frame thumbnail
  // is. Without a thumbnail there's nothing to analyze.
  if (item.kind === "VIDEO" && !item.thumbnailPath) return false;
  if (!manual && Date.now() < aiPausedUntil) return false;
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
    if (!result.description) throw new Error("No description came back");
    aiFailures = 0;

    await prisma.mediaItem.update({
      where: { id: item.id },
      data: {
        aiDescription: result.description,
        aiSuggestedName: result.suggestedName,
        aiSuggestedAssetId: result.suggestedAssetId,
        aiAnalyzedAt: new Date(),
      },
    });
    if (config.autoTagEnabled) await addAutoTags(item.id, result.tags);
    return true;
  } catch {
    // Leave aiAnalyzedAt null so a later scan retries this item.
    if (!manual && ++aiFailures >= AI_MAX_FAILURES) {
      aiFailures = 0;
      aiPausedUntil = Date.now() + AI_PAUSE_MS;
    }
    return false;
  }
}

/** Generates a thumbnail for a photo or video at `absPath`; null when it can't be read. */
export function generateThumbnail(kind: string, absPath: string, durationSec?: number | null): Promise<string | null> {
  return kind === "PHOTO" ? generatePhotoThumbnail(absPath) : generateVideoThumbnail(absPath, durationSec ?? undefined);
}

export interface IngestMediaFileOptions {
  absPath: string;
  relPath: string;
  kind: "PHOTO" | "VIDEO";
  fileSize: number;
  modifiedAt: Date;
  /** The id to give a new item, when the sender already has one for it (see services/sync.ts). */
  id?: string;
  /** The file's sha1, if the caller already worked it out. */
  checksum?: string;

  /** Trusted metadata supplied by the caller, taking precedence over what we extract ourselves. */
  overrideGpsLat?: number;
  overrideGpsLon?: number;
  overrideCapturedAt?: Date;
  /** Used only when the file itself doesn't say when it was taken. */
  fallbackCapturedAt?: Date;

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
 *
 * When the item is already in the archive, what people decided about it (its
 * asset, that it was reviewed, a corrected map pin) is kept.
 */
export async function ingestMediaFile(opts: IngestMediaFileOptions) {
  const include = { asset: true } as const;
  const findExisting = () =>
    opts.externalSource && opts.externalId
      ? prisma.mediaItem.findUnique({
          where: { externalSource_externalId: { externalSource: opts.externalSource, externalId: opts.externalId } },
        })
      : prisma.mediaItem.findUnique({ where: { relPath: opts.relPath } });

  const checksum = opts.checksum ?? (await sha1File(opts.absPath).catch(() => undefined));
  let existing = await findExisting();
  if (existing && checksum && existing.checksum === checksum && existing.relPath === opts.relPath) {
    // The same picture with a new timestamp (a copy, a restore, a sync tool): nothing to re-read.
    return prisma.mediaItem.update({
      where: { id: existing.id },
      data: { fileSize: opts.fileSize, modifiedAt: opts.modifiedAt },
      include,
    });
  }

  const meta =
    opts.kind === "PHOTO"
      ? await extractPhotoMetadata(opts.absPath)
      : await extractVideoMetadata(opts.absPath);

  const keepPin = existing?.gpsLat != null && existing.gpsLon != null && opts.overrideGpsLat === undefined;
  const gpsLat = keepPin ? existing!.gpsLat! : (opts.overrideGpsLat ?? meta.gpsLat);
  const gpsLon = keepPin ? existing!.gpsLon! : (opts.overrideGpsLon ?? meta.gpsLon);
  const capturedAt = opts.overrideCapturedAt ?? meta.capturedAt ?? opts.fallbackCapturedAt;

  const thumbnailPath = await generateThumbnail(opts.kind, opts.absPath, meta.durationSec);

  let locationName: string | null = null;
  let address: string | null = null;
  if (keepPin) {
    ({ locationName, address } = existing!);
  } else if (gpsLat !== undefined && gpsLon !== undefined) {
    const geo = await reverseGeocode(gpsLat, gpsLon);
    locationName = geo?.locationName ?? null;
    address = geo?.address ?? null;
  }

  let assetId: string | null;
  let needsReview: boolean;
  if (opts.explicitAssetId !== undefined) {
    assetId = opts.explicitAssetId;
    needsReview = assetId ? !opts.markReviewed : true;
  } else if (existing && (existing.assetId || !existing.needsReview)) {
    ({ assetId, needsReview } = existing);
  } else {
    assetId = await resolveAsset(opts.relPath, gpsLat, gpsLon);
    needsReview = true;
  }

  const data = {
    relPath: opts.relPath,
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
    rawMetadata: meta.raw ? stringifyMetadata(meta.raw) : null,
    assetId: assetId ?? undefined,
    needsReview,
    externalSource: opts.externalSource,
    externalId: opts.externalId,
  };

  const update = (id: string) => prisma.mediaItem.update({ where: { id }, data, include });
  let saved;
  if (existing) {
    saved = await update(existing.id);
    if (existing.thumbnailPath !== thumbnailPath) await removeThumbnail(existing.thumbnailPath);
  } else {
    try {
      saved = await prisma.mediaItem.create({ data: { id: opts.id, ...data }, include });
    } catch (err) {
      // A scan and an upload can reach the same new file together; whoever is second updates the row instead.
      existing = await findExisting();
      if (!existing) throw err;
      saved = await update(existing.id);
      await removeThumbnail(existing.thumbnailPath);
    }
  }

  // Awaited (not fire-and-forget) so calls stay sequential — Ollama only
  // runs one inference at a time per model anyway, and the scanner already
  // processes files one by one in the background, so this just adds a
  // fraction of a second per new photo rather than a burst of concurrent
  // requests. Runs only for items not yet analyzed.
  if (!saved.aiAnalyzedAt && (await runAiAnalysis(saved))) {
    return prisma.mediaItem.findUniqueOrThrow({ where: { id: saved.id }, include });
  }

  return saved;
}

/** The searchable metadata blob, without binary fields (embedded previews, maker notes) that only bloat the database. */
function stringifyMetadata(raw: Record<string, unknown>): string {
  return JSON.stringify(raw, (_key, value) =>
    // Buffers arrive here already turned into { type: "Buffer", data: [...] } by their toJSON.
    ArrayBuffer.isView(value) || (value && typeof value === "object" && value.type === "Buffer") ? undefined : value,
  );
}
