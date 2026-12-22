import { stripUnsortedSegment } from "../services/suggestedNames.js";
import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
import { reverseGeocode } from "../services/geocode.js";
import { MEDIA_LIST_SELECT } from "../services/mediaList.js";
import { runAiAnalysis } from "../services/mediaIngest.js";
import { sanitizeBaseName } from "../services/fileOrganize.js";
import { photoPreview } from "../services/thumbnails.js";
import { toCsv } from "../utils/csv.js";
import { HttpError } from "../utils/httpError.js";
import { mimeForExt, playableMime } from "../utils/mime.js";
import { parsePaging } from "../utils/paging.js";
import { sendDiskFile } from "../utils/sendFile.js";
import { contentDisposition } from "../utils/contentDisposition.js";
import { checkAssetId, checkIds, checkTagNames, parseDate, rangeEnd, rangeStart } from "../utils/validate.js";
import { isGone } from "../utils/volume.js";

const MEDIA_DETAIL_INCLUDE = {
  asset: { include: { assetType: true } },
  aiSuggestedAsset: { select: { id: true, name: true } },
  tags: { include: { tag: true } },
} as const;

// Formats browsers can't show in an <img>; /preview sends a JPEG of these instead.
const NEEDS_PREVIEW = new Set([".heic", ".heif", ".tif", ".tiff"]);

interface ListQuery {
  assetId?: string;
  assetTypeId?: string;
  kind?: "PHOTO" | "VIDEO";
  tag?: string;
  from?: string;
  to?: string;
  q?: string;
  unassigned?: string;
  needsReview?: string;
  page?: string;
  pageSize?: string;
}

function buildMediaWhere(query: ListQuery): Record<string, unknown> {
  const { assetId, assetTypeId, kind, tag, from, to, q, unassigned, needsReview } = query;
  const where: Record<string, unknown> = { deletedAt: null };
  if (assetId) where.assetId = assetId;
  if (unassigned === "true") where.assetId = null;
  if (needsReview === "true") where.needsReview = true;
  else if (needsReview === "false") where.needsReview = false;
  if (kind) where.kind = kind;
  if (assetTypeId) where.asset = { assetTypeId };
  if (tag) where.tags = { some: { tag: { name: tag } } };
  if (q) where.fileName = { contains: q };
  if (from || to) {
    where.capturedAt = {
      ...(from ? { gte: rangeStart(from) } : {}),
      ...(to ? { lte: rangeEnd(to) } : {}),
    };
  }
  return where;
}

/** Returns a message if the list/export query has a malformed date, so the route can answer 400 instead of letting Prisma throw a 500. */
function mediaQueryError(query: ListQuery): string | null {
  for (const [field, value] of [["from", query.from], ["to", query.to]] as const) {
    const parsed = parseDate(value, field);
    if (!parsed.ok) return parsed.error;
  }
  return null;
}

export default async function mediaRoutes(app: FastifyInstance) {
  app.get<{ Querystring: ListQuery }>("/api/media", async (req, reply) => {
    const queryError = mediaQueryError(req.query);
    if (queryError) return reply.code(400).send({ error: queryError });
    const where = buildMediaWhere(req.query);
    const { page, pageSize, skip, take } = parsePaging(req.query, 60);

    const [items, total] = await Promise.all([
      prisma.mediaItem.findMany({
        where,
        // id breaks ties, so photos with the same (or no) date can't repeat or go missing between pages.
        orderBy: [{ capturedAt: "desc" }, { id: "asc" }],
        skip,
        take,
        select: MEDIA_LIST_SELECT,
      }),
      prisma.mediaItem.count({ where }),
    ]);

    return { items, total, page, pageSize };
  });

  /** Exports the same filtered list as GET /api/media, in full (no pagination), as CSV. */
  app.get<{ Querystring: ListQuery }>("/api/media/export.csv", async (req, reply) => {
    const queryError = mediaQueryError(req.query);
    if (queryError) return reply.code(400).send({ error: queryError });
    const where = buildMediaWhere(req.query);
    const items = await prisma.mediaItem.findMany({
      where,
      orderBy: { capturedAt: "desc" },
      select: {
        fileName: true,
        kind: true,
        capturedAt: true,
        gpsLat: true,
        gpsLon: true,
        locationName: true,
        needsReview: true,
        fileSize: true,
        asset: { select: { name: true } },
        tags: { select: { tag: { select: { name: true } } } },
      },
    });

    const csv = toCsv(
      [
        "fileName",
        "kind",
        "capturedAt",
        "asset",
        "gpsLat",
        "gpsLon",
        "locationName",
        "tags",
        "needsReview",
        "fileSizeBytes",
      ],
      items.map((item) => ({
        fileName: item.fileName,
        kind: item.kind,
        capturedAt: item.capturedAt?.toISOString() ?? "",
        asset: item.asset?.name ?? "",
        gpsLat: item.gpsLat ?? "",
        gpsLon: item.gpsLon ?? "",
        locationName: item.locationName ?? "",
        tags: item.tags.map((t) => t.tag.name).join("; "),
        needsReview: item.needsReview,
        fileSizeBytes: item.fileSize,
      })),
    );

    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("Content-Disposition", 'attachment; filename="media-export.csv"');
    return reply.send(csv);
  });

  /** Lightweight feed of geotagged media for the map view — one marker per photo/video. */
  app.get<{ Querystring: { assetId?: string } }>("/api/media/geo", async (req) => {
    const items = await prisma.mediaItem.findMany({
      where: {
        deletedAt: null,
        gpsLat: { not: null },
        gpsLon: { not: null },
        ...(req.query.assetId ? { assetId: req.query.assetId } : {}),
      },
      orderBy: { capturedAt: "desc" },
      select: {
        id: true,
        fileName: true,
        kind: true,
        gpsLat: true,
        gpsLon: true,
        capturedAt: true,
        locationName: true,
        asset: { select: { id: true, name: true } },
      },
    });
    return { items };
  });

  app.get("/api/media/duplicates", async () => {
    const groups = await prisma.mediaItem.groupBy({
      by: ["checksum"],
      where: { checksum: { not: null }, deletedAt: null },
      _count: { checksum: true },
      having: { checksum: { _count: { gt: 1 } } },
    });

    const checksums = groups.map((g) => g.checksum).filter((c): c is string => !!c);
    if (!checksums.length) {
      return { groups: [], totalDuplicateFiles: 0, wastedBytes: 0 };
    }

    const items = [];
    for (let i = 0; i < checksums.length; i += 500) {
      items.push(
        ...(await prisma.mediaItem.findMany({
          where: { checksum: { in: checksums.slice(i, i + 500) }, deletedAt: null },
          orderBy: [{ checksum: "asc" }, { importedAt: "asc" }],
          select: MEDIA_LIST_SELECT,
        })),
      );
    }

    const byChecksum = new Map<string, typeof items>();
    for (const item of items) {
      const list = byChecksum.get(item.checksum!) ?? [];
      list.push(item);
      byChecksum.set(item.checksum!, list);
    }

    let wastedBytes = 0;
    let totalDuplicateFiles = 0;
    const resultGroups = [...byChecksum.entries()]
      .map(([checksum, groupItems]) => {
        // The oldest import is treated as the "original"; every later copy
        // sharing the same checksum counts toward wasted space.
        wastedBytes += groupItems.slice(1).reduce((sum, i) => sum + i.fileSize, 0);
        totalDuplicateFiles += groupItems.length;
        return { checksum, count: groupItems.length, items: groupItems };
      })
      .sort((a, b) => b.count - a.count);

    return { groups: resultGroups, totalDuplicateFiles, wastedBytes };
  });

  app.get<{ Params: { id: string } }>("/api/media/:id", async (req, reply) => {
    const item = await prisma.mediaItem.findUnique({
      where: { id: req.params.id },
      include: MEDIA_DETAIL_INCLUDE,
    });
    if (!item || item.deletedAt) return reply.code(404).send({ error: "not found" });
    return item;
  });

  app.patch<{
    Params: { id: string };
    Body: {
      assetId?: string | null;
      needsReview?: boolean;
      tagNames?: string[];
      gpsLat?: number;
      gpsLon?: number;
    };
  }>("/api/media/:id", async (req, reply) => {
    const { needsReview, gpsLat, gpsLon } = req.body;
    if (needsReview !== undefined && typeof needsReview !== "boolean") {
      return reply.code(400).send({ error: "needsReview must be true or false" });
    }
    const assetId = await checkAssetId(req.body.assetId);
    const tagNames = req.body.tagNames === undefined ? undefined : checkTagNames(req.body.tagNames);
    const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id } });
    if (!item) return reply.code(404).send({ error: "not found" });

    const movingPin = gpsLat !== undefined && gpsLon !== undefined;
    if (
      movingPin &&
      (!Number.isFinite(gpsLat) || !Number.isFinite(gpsLon) || Math.abs(gpsLat) > 90 || Math.abs(gpsLon) > 180)
    ) {
      return reply.code(400).send({ error: "gpsLat/gpsLon must be valid coordinates" });
    }

    // Best-effort: re-resolve the location name/address for the new spot,
    // same as a fresh import would — never block the move on this.
    const geo = movingPin ? await reverseGeocode(gpsLat, gpsLon).catch(() => null) : null;

    await prisma.mediaItem.update({
      where: { id: req.params.id },
      data: {
        ...(assetId !== undefined ? { assetId } : {}),
        ...(needsReview !== undefined ? { needsReview } : {}),
        ...(movingPin
          ? { gpsLat, gpsLon, locationName: geo?.locationName ?? null, address: geo?.address ?? null }
          : {}),
      },
    });

    if (assetId !== undefined && assetId !== item.assetId) {
      await logAction(req, "media.reassign", "MediaItem", item.id, {
        fileName: item.fileName,
        fromAssetId: item.assetId,
        toAssetId: assetId,
      });
    }

    if (movingPin) {
      await logAction(req, "media.relocate", "MediaItem", item.id, {
        fileName: item.fileName,
        from: item.gpsLat !== null && item.gpsLon !== null ? { lat: item.gpsLat, lon: item.gpsLon } : null,
        to: { lat: gpsLat, lon: gpsLon },
      });
    }

    if (tagNames) {
      const tags: { id: string }[] = [];
      for (const name of tagNames) tags.push(await prisma.tag.upsert({ where: { name }, create: { name }, update: {} }));
      await prisma.$transaction([
        prisma.mediaTag.deleteMany({ where: { mediaItemId: item.id } }),
        prisma.mediaTag.createMany({ data: tags.map((tag) => ({ mediaItemId: item.id, tagId: tag.id })) }),
      ]);
      await logAction(req, "media.retag", "MediaItem", item.id, { fileName: item.fileName, tagNames });
    }

    return prisma.mediaItem.findUnique({
      where: { id: req.params.id },
      include: MEDIA_DETAIL_INCLUDE,
    });
  });

  /** Reassigns a batch of items to one asset (or unassigns them) in one call, from Gallery/Search multi-select. */
  app.post<{ Body: { ids?: string[]; assetId?: string | null } }>("/api/media/bulk-assign", async (req, reply) => {
    const ids = checkIds(req.body.ids);
    const assetId = await checkAssetId(req.body.assetId);
    if (assetId === undefined) return reply.code(400).send({ error: "assetId required (null to unassign)" });

    const { count } = await prisma.mediaItem.updateMany({
      where: { id: { in: ids }, deletedAt: null },
      data: { assetId, needsReview: false },
    });
    await logAction(req, "media.bulk-assign", "MediaItem", null, { count, ids, assetId });
    return { count };
  });

  /** Adds one or more tags (union, doesn't remove existing ones) to a batch of items. */
  app.post<{ Body: { ids?: string[]; tagNames?: string[] } }>("/api/media/bulk-tag", async (req, reply) => {
    const ids = checkIds(req.body.ids);
    const tagNames = checkTagNames(req.body.tagNames);
    if (!tagNames.length) return reply.code(400).send({ error: "tagNames required" });

    const items = await prisma.mediaItem.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: { id: true, tags: { select: { tagId: true } } },
    });
    const tags: { id: string }[] = [];
    for (const name of tagNames) tags.push(await prisma.tag.upsert({ where: { name }, create: { name }, update: {} }));
    await prisma.mediaTag.createMany({
      data: items.flatMap((item) => {
        const has = new Set(item.tags.map((t) => t.tagId));
        return tags.filter((tag) => !has.has(tag.id)).map((tag) => ({ mediaItemId: item.id, tagId: tag.id }));
      }),
    });
    await logAction(req, "media.bulk-tag", "MediaItem", null, { count: items.length, ids, tagNames });
    return { count: items.length };
  });

  /**
   * Soft-deletes a batch of items (same semantics as the single-item
   * DELETE) — moved to Trash, not actually removed until restored or purged.
   */
  app.post<{ Body: { ids?: string[] } }>("/api/media/bulk-delete", async (req, reply) => {
    const ids = checkIds(req.body.ids);

    const { count } = await prisma.mediaItem.updateMany({
      where: { id: { in: ids }, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    await logAction(req, "media.bulk-delete", "MediaItem", null, { count, ids });
    return { count };
  });

  /** Manually (re-)runs local vision-model analysis for one item, regardless of prior state. */
  app.post<{ Params: { id: string } }>("/api/media/:id/analyze", async (req, reply) => {
    const item = await prisma.mediaItem.findUnique({
      where: { id: req.params.id },
      include: { asset: { select: { name: true } } },
    });
    if (!item) return reply.code(404).send({ error: "not found" });
    if (!config.aiVisionEnabled) return reply.code(400).send({ error: "AI analysis is not enabled" });

    if (!(await runAiAnalysis(item, { manual: true }))) {
      return reply.code(502).send({ error: "The AI didn't describe this one. Check that Ollama is running and the vision model is installed" });
    }
    return prisma.mediaItem.findUnique({ where: { id: item.id }, include: MEDIA_DETAIL_INCLUDE });
  });

  /**
   * Renames a media item's original file on the NAS to `desiredFileName`,
   * updating relPath/fileName to match. Never overwrites an existing file —
   * appends "-2", "-3", etc. on a collision.
   */
  async function renameMediaFile(item: { id: string; relPath: string }, desiredFileName: string) {
    const dir = path.dirname(item.relPath);
    const join = (name: string) => (dir === "." ? name : `${dir}/${name}`);

    if (await isGone(path.join(config.mediaRoot, item.relPath))) {
      throw new HttpError(404, "The file isn't on the storage volume right now, so it can't be renamed");
    }
    let fileName = desiredFileName;
    let relPath = join(fileName);
    const ext = path.extname(fileName);
    const base = fileName.slice(0, fileName.length - ext.length);
    for (let n = 2; await fs.access(path.join(config.mediaRoot, relPath)).then(() => true, () => false); n++) {
      fileName = `${base}-${n}${ext}`;
      relPath = join(fileName);
    }

    await fs.rename(path.join(config.mediaRoot, item.relPath), path.join(config.mediaRoot, relPath));

    try {
      return await prisma.mediaItem.update({ where: { id: item.id }, data: { relPath, fileName }, include: MEDIA_DETAIL_INCLUDE });
    } catch (err) {
      // Put it back, so the file and its record agree.
      await fs.rename(path.join(config.mediaRoot, relPath), path.join(config.mediaRoot, item.relPath)).catch(() => undefined);
      throw err;
    }
  }

  /** Renames the original file on the NAS to the AI-suggested standardized name. */
  app.post<{ Params: { id: string } }>("/api/media/:id/apply-suggested-name", async (req, reply) => {
    const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id } });
    if (!item) return reply.code(404).send({ error: "not found" });
    if (!item.aiSuggestedName) return reply.code(400).send({ error: "no suggested name available" });

    const updated = await renameMediaFile(item, stripUnsortedSegment(item.aiSuggestedName));
    await logAction(req, "media.rename", "MediaItem", item.id, { from: item.fileName, to: updated.fileName });
    return updated;
  });

  /**
   * Renames to a name you choose, for whenever the AI suggestion isn't
   * available (e.g. AI disabled) or you'd just rather type your own. Only
   * takes the base name — the original extension is always kept, since the
   * scanner uses it to recognize the file as media at all on the next scan.
   */
  app.post<{ Params: { id: string }; Body: { name?: string } }>("/api/media/:id/rename", async (req, reply) => {
    const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id } });
    if (!item) return reply.code(404).send({ error: "not found" });

    let sanitized: string;
    try {
      // The same rules as files: stays in its own folder, and no characters a Windows/SMB share refuses.
      sanitized = sanitizeBaseName(String(req.body.name ?? ""));
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }

    const ext = path.extname(item.relPath);
    const updated = await renameMediaFile(item, `${sanitized}${ext}`);
    await logAction(req, "media.rename", "MediaItem", item.id, { from: item.fileName, to: updated.fileName });
    return updated;
  });

  // Not counted against the per-IP rate limit: one Gallery page is 48 of
  // these, so ordinary browsing hit the limit and pictures stopped loading.
  app.get<{ Params: { id: string } }>("/api/media/:id/thumbnail", { config: { rateLimit: false } }, async (req, reply) => {
    const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id }, select: { thumbnailPath: true } });
    if (!item?.thumbnailPath) return reply.code(404).send();
    return sendDiskFile(req, reply, path.join(config.thumbnailDir, item.thumbnailPath), {
      contentType: "image/jpeg",
      cacheControl: "private, max-age=86400",
    });
  });

  /** The photo at full size in a format any browser shows: the original, or a JPEG of it for HEIC/TIFF. */
  app.get<{ Params: { id: string } }>("/api/media/:id/preview", async (req, reply) => {
    const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id }, select: { id: true, relPath: true, kind: true } });
    if (!item || item.kind !== "PHOTO") return reply.code(404).send({ error: "not found" });
    const ext = path.extname(item.relPath).toLowerCase();
    if (!NEEDS_PREVIEW.has(ext)) {
      return sendDiskFile(req, reply, path.join(config.mediaRoot, item.relPath), { contentType: mimeForExt(ext), disposition: "inline" });
    }
    const preview = await photoPreview(item).catch(() => null);
    if (!preview) return reply.code(404).send({ error: "This photo can't be previewed" });
    return sendDiskFile(req, reply, preview, { contentType: "image/jpeg", cacheControl: "private, max-age=3600" });
  });

  app.get<{ Params: { id: string } }>("/api/media/:id/original", async (req, reply) => {
    const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id }, select: { relPath: true, fileName: true } });
    if (!item) return reply.code(404).send();
    return sendDiskFile(req, reply, path.join(config.mediaRoot, item.relPath), {
      contentType: playableMime(path.extname(item.relPath)),
      disposition: contentDisposition("inline", item.fileName),
    });
  });

  /**
   * Soft-deletes a media item — moved to Trash (see routes/trash.ts), not
   * actually removed from the database or the NAS until restored or
   * purged after config.trashRetentionDays. Used from the Duplicates page
   * to remove redundant copies, among other places.
   */
  app.delete<{ Params: { id: string } }>("/api/media/:id", async (req, reply) => {
    const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id } });
    if (!item || item.deletedAt) return reply.code(404).send({ error: "not found" });

    await prisma.mediaItem.update({ where: { id: item.id }, data: { deletedAt: new Date() } });
    await logAction(req, "media.delete", "MediaItem", item.id, { fileName: item.fileName, relPath: item.relPath });
    return reply.code(204).send();
  });
}
