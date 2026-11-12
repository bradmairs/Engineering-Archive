import { stripUnsortedSegment } from "../services/suggestedNames.js";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
import { reverseGeocode } from "../services/geocode.js";
import { runAiAnalysis } from "../services/mediaIngest.js";
import { toCsv } from "../utils/csv.js";
import { mimeForExt } from "../utils/mime.js";
import { contentDisposition } from "../utils/contentDisposition.js";
import { parseDate } from "../utils/validate.js";

const MEDIA_DETAIL_INCLUDE = {
  asset: { include: { assetType: true } },
  aiSuggestedAsset: { select: { id: true, name: true } },
  tags: { include: { tag: true } },
} as const;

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
      ...(from ? { gte: new Date(from) } : {}),
      ...(to ? { lte: new Date(to) } : {}),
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
    const page = Math.max(1, Number(req.query.page ?? 1));
    const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize ?? 60)));

    const [items, total] = await Promise.all([
      prisma.mediaItem.findMany({
        where,
        orderBy: { capturedAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { asset: { include: { assetType: true } }, tags: { include: { tag: true } } },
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
      include: { asset: true, tags: { include: { tag: true } } },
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
        thumbnailPath: true,
        assetId: true,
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

    const items = await prisma.mediaItem.findMany({
      where: { checksum: { in: checksums }, deletedAt: null },
      orderBy: [{ checksum: "asc" }, { importedAt: "asc" }],
      include: { asset: { select: { id: true, name: true } } },
    });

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
      notes?: string | null;
    };
  }>("/api/media/:id", async (req, reply) => {
    const { assetId, needsReview, tagNames, gpsLat, gpsLon, notes } = req.body;
    if (notes !== undefined && notes !== null && typeof notes !== "string") {
      return reply.code(400).send({ error: "notes must be a string or null" });
    }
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
        ...(notes !== undefined ? { notes: notes?.trim().slice(0, 4000) || null } : {}),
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
      await prisma.mediaTag.deleteMany({ where: { mediaItemId: req.params.id } });
      for (const name of tagNames) {
        const tag = await prisma.tag.upsert({ where: { name }, create: { name }, update: {} });
        await prisma.mediaTag.create({ data: { mediaItemId: req.params.id, tagId: tag.id } });
      }
      await logAction(req, "media.retag", "MediaItem", item.id, { fileName: item.fileName, tagNames });
    }

    return prisma.mediaItem.findUnique({
      where: { id: req.params.id },
      include: MEDIA_DETAIL_INCLUDE,
    });
  });

  /** Reassigns a batch of items to one asset (or unassigns them) in one call, from Gallery/Search multi-select. */
  app.post<{ Body: { ids?: string[]; assetId?: string | null } }>("/api/media/bulk-assign", async (req, reply) => {
    const { ids, assetId } = req.body ?? {};
    if (!ids?.length) return reply.code(400).send({ error: "ids required" });

    const { count } = await prisma.mediaItem.updateMany({
      where: { id: { in: ids } },
      data: { assetId, needsReview: false },
    });
    await logAction(req, "media.bulk-assign", "MediaItem", null, { count, ids, assetId });
    return { count };
  });

  /** Adds one or more tags (union, doesn't remove existing ones) to a batch of items. */
  app.post<{ Body: { ids?: string[]; tagNames?: string[] } }>("/api/media/bulk-tag", async (req, reply) => {
    const { ids, tagNames } = req.body ?? {};
    if (!ids?.length || !tagNames?.length) return reply.code(400).send({ error: "ids and tagNames required" });

    const tags = await Promise.all(
      tagNames.map((name) => prisma.tag.upsert({ where: { name }, create: { name }, update: {} })),
    );
    for (const id of ids) {
      for (const tag of tags) {
        await prisma.mediaTag
          .create({ data: { mediaItemId: id, tagId: tag.id } })
          .catch(() => undefined); // already tagged — composite PK collision is expected, not an error
      }
    }
    await logAction(req, "media.bulk-tag", "MediaItem", null, { count: ids.length, ids, tagNames });
    return { count: ids.length };
  });

  /**
   * Soft-deletes a batch of items (same semantics as the single-item
   * DELETE) — moved to Trash, not actually removed until restored or purged.
   */
  app.post<{ Body: { ids?: string[] } }>("/api/media/bulk-delete", async (req, reply) => {
    const { ids } = req.body ?? {};
    if (!ids?.length) return reply.code(400).send({ error: "ids required" });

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

    await runAiAnalysis(item);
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

    let fileName = desiredFileName;
    let relPath = join(fileName);
    const ext = path.extname(fileName);
    const base = fileName.slice(0, fileName.length - ext.length);
    for (let n = 2; await fs.access(path.join(config.mediaRoot, relPath)).then(() => true, () => false); n++) {
      fileName = `${base}-${n}${ext}`;
      relPath = join(fileName);
    }

    await fs.rename(path.join(config.mediaRoot, item.relPath), path.join(config.mediaRoot, relPath));

    return prisma.mediaItem.update({
      where: { id: item.id },
      data: { relPath, fileName },
      include: MEDIA_DETAIL_INCLUDE,
    });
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

    const raw = (req.body?.name ?? "").trim();
    // Strip path separators/parent-dir references so this can never write
    // outside the item's own folder, and collapse to a safe length.
    const sanitized = raw.replace(/[/\\]/g, "_").replace(/\.\./g, "_").slice(0, 150).trim();
    if (!sanitized) return reply.code(400).send({ error: "name cannot be empty" });

    const ext = path.extname(item.relPath);
    const updated = await renameMediaFile(item, `${sanitized}${ext}`);
    await logAction(req, "media.rename", "MediaItem", item.id, { from: item.fileName, to: updated.fileName });
    return updated;
  });

  app.get<{ Params: { id: string } }>("/api/media/:id/thumbnail", async (req, reply) => {
    const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id } });
    if (!item?.thumbnailPath) return reply.code(404).send();
    const abs = path.join(config.thumbnailDir, item.thumbnailPath);
    reply.header("Content-Type", "image/jpeg");
    reply.header("Cache-Control", "public, max-age=86400");
    return reply.send(createReadStream(abs));
  });

  app.get<{ Params: { id: string } }>("/api/media/:id/original", async (req, reply) => {
    const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id } });
    if (!item) return reply.code(404).send();
    const abs = path.join(config.mediaRoot, item.relPath);
    const ext = path.extname(item.relPath).toLowerCase();

    // Chrome/Firefox refuse to play <video> sources served as
    // "video/quicktime" even when the underlying codec (almost always
    // H.264 for iPhone footage) is otherwise fully compatible — .mov and
    // .mp4 are both just the ISO base media container, so relabeling is
    // enough to unblock playback everywhere except genuinely HEVC-encoded
    // clips, which only Safari decodes either way.
    reply.header("Content-Type", ext === ".mov" ? "video/mp4" : mimeForExt(ext));
    reply.header("Content-Disposition", contentDisposition("inline", item.fileName));
    reply.header("Accept-Ranges", "bytes");

    // Video/audio playback needs byte-range support to seek — without it
    // the browser can only play from the start and, for a multi-hundred-MB
    // file, may not visibly start playing at all until fully downloaded.
    const range = req.headers.range;
    const rangeMatch = typeof range === "string" ? /^bytes=(\d+)-(\d*)$/.exec(range) : null;
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = rangeMatch[2] ? Number(rangeMatch[2]) : item.fileSize - 1;
      if (start > end || end >= item.fileSize) {
        reply.code(416).header("Content-Range", `bytes */${item.fileSize}`);
        return reply.send();
      }
      reply.code(206);
      reply.header("Content-Range", `bytes ${start}-${end}/${item.fileSize}`);
      reply.header("Content-Length", String(end - start + 1));
      return reply.send(createReadStream(abs, { start, end }));
    }

    reply.header("Content-Length", String(item.fileSize));
    return reply.send(createReadStream(abs));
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
