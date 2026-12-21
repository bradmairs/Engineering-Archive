import fs from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { intParam } from "../utils/paging.js";

async function diskUsage(mountPath: string): Promise<{ freeBytes: number; totalBytes: number } | null> {
  try {
    const stat = await fs.statfs(mountPath);
    return { freeBytes: stat.bavail * stat.bsize, totalBytes: stat.blocks * stat.bsize };
  } catch {
    // statfs isn't supported on every platform/filesystem — storage usage
    // is a nice-to-have, so just omit it rather than failing the endpoint.
    return null;
  }
}

export default async function statsRoutes(app: FastifyInstance) {
  app.get("/api/stats", async () => {
    const [
      totalMedia,
      totalPhotos,
      totalVideos,
      unassignedMedia,
      needsReview,
      totalFiles,
      filesNeedReview,
      totalAssets,
      byAssetType,
      aiAnalyzed,
      aiSuggestionsPending,
      totalDrawings,
      totalDrawingSets,
    ] = await Promise.all([
      prisma.mediaItem.count({ where: { deletedAt: null } }),
      prisma.mediaItem.count({ where: { deletedAt: null, kind: "PHOTO" } }),
      prisma.mediaItem.count({ where: { deletedAt: null, kind: "VIDEO" } }),
      prisma.mediaItem.count({ where: { deletedAt: null, assetId: null } }),
      prisma.mediaItem.count({ where: { deletedAt: null, needsReview: true } }),
      prisma.fileDocument.count({ where: { deletedAt: null } }),
      prisma.fileDocument.count({ where: { deletedAt: null, needsReview: true } }),
      prisma.asset.count({ where: { deletedAt: null } }),
      prisma.assetType.findMany({
        select: { id: true, label: true, color: true, _count: { select: { assets: { where: { deletedAt: null } } } } },
      }),
      prisma.mediaItem.count({ where: { deletedAt: null, aiAnalyzedAt: { not: null } } }),
      prisma.mediaItem.count({ where: { deletedAt: null, aiSuggestedName: { not: null } } }),
      prisma.drawing.count(),
      prisma.drawingSet.count(),
    ]);

    return {
      totalMedia,
      totalPhotos,
      totalVideos,
      unassignedMedia,
      needsReview,
      totalFiles,
      filesNeedReview,
      totalAssets,
      byAssetType,
      aiEnabled: config.aiVisionEnabled,
      aiAnalyzed,
      aiSuggestionsPending,
      ocrEnabled: config.ocrEnabled,
      totalDrawings,
      totalDrawingSets,
    };
  });

  /**
   * The Dashboard's activity widgets: what was added each day for the last
   * `days` (bucketed in the viewer's time zone, `tzOffset` = the browser's
   * getTimezoneOffset()), the latest photos/videos and drawings.
   */
  app.get<{ Querystring: { days?: string; tzOffset?: string } }>("/api/stats/activity", async (req) => {
    const days = intParam(req.query.days, 30, 7, 90);
    const offsetMs = intParam(req.query.tzOffset, 0, -900, 900) * 60_000;
    const localDay = (d: Date) => new Date(d.getTime() - offsetMs).toISOString().slice(0, 10);
    const todayLocal = localDay(new Date());
    const start = new Date(Date.parse(`${todayLocal}T00:00:00Z`) + offsetMs - (days - 1) * 86_400_000);

    const [media, files, drawings, recentMedia, recentDrawings] = await Promise.all([
      prisma.mediaItem.findMany({ where: { deletedAt: null, importedAt: { gte: start } }, select: { importedAt: true } }),
      prisma.fileDocument.findMany({ where: { deletedAt: null, importedAt: { gte: start } }, select: { importedAt: true } }),
      prisma.drawing.findMany({ where: { createdAt: { gte: start } }, select: { createdAt: true } }),
      prisma.mediaItem.findMany({
        where: { deletedAt: null, thumbnailPath: { not: null } },
        orderBy: { importedAt: "desc" },
        take: 10,
        select: { id: true, fileName: true, kind: true, thumbnailPath: true, importedAt: true, capturedAt: true, asset: { select: { id: true, name: true } } },
      }),
      prisma.drawing.findMany({
        orderBy: { createdAt: "desc" },
        take: 6,
        select: { id: true, title: true, drawingNumber: true, revision: true, createdAt: true, set: { select: { id: true, name: true } } },
      }),
    ]);

    const series = new Map<string, { date: string; media: number; files: number; drawings: number }>();
    for (let i = 0; i < days; i++) {
      const date = new Date(Date.parse(`${todayLocal}T00:00:00Z`) - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10);
      series.set(date, { date, media: 0, files: 0, drawings: 0 });
    }
    const bump = (d: Date, key: "media" | "files" | "drawings") => {
      const row = series.get(localDay(d));
      if (row) row[key]++;
    };
    media.forEach((m) => bump(m.importedAt, "media"));
    files.forEach((f) => bump(f.importedAt, "files"));
    drawings.forEach((d) => bump(d.createdAt, "drawings"));

    return { days: [...series.values()], recentMedia, recentDrawings };
  });

  /** Storage/disk usage breakdown for the Dashboard's storage widget. */
  app.get("/api/stats/storage", async () => {
    const [mediaTotal, fileTotal, mediaByAsset, fileByAsset, mediaDisk, filesDisk] = await Promise.all([
      prisma.mediaItem.aggregate({ where: { deletedAt: null }, _sum: { fileSize: true } }),
      prisma.fileDocument.aggregate({ where: { deletedAt: null }, _sum: { fileSize: true } }),
      prisma.mediaItem.groupBy({
        by: ["assetId"],
        where: { deletedAt: null, assetId: { not: null } },
        _sum: { fileSize: true },
      }),
      prisma.fileDocument.groupBy({
        by: ["assetId"],
        where: { deletedAt: null, assetId: { not: null } },
        _sum: { fileSize: true },
      }),
      diskUsage(config.mediaRoot),
      diskUsage(config.filesRoot),
    ]);

    const byAsset = new Map<string, { mediaBytes: number; fileBytes: number }>();
    for (const row of mediaByAsset) {
      const entry = byAsset.get(row.assetId!) ?? { mediaBytes: 0, fileBytes: 0 };
      entry.mediaBytes = row._sum.fileSize ?? 0;
      byAsset.set(row.assetId!, entry);
    }
    for (const row of fileByAsset) {
      const entry = byAsset.get(row.assetId!) ?? { mediaBytes: 0, fileBytes: 0 };
      entry.fileBytes = row._sum.fileSize ?? 0;
      byAsset.set(row.assetId!, entry);
    }

    const topAssetIds = [...byAsset.entries()]
      .sort((a, b) => b[1].mediaBytes + b[1].fileBytes - (a[1].mediaBytes + a[1].fileBytes))
      .slice(0, 10)
      .map(([assetId]) => assetId);
    const assets = await prisma.asset.findMany({ where: { id: { in: topAssetIds } }, select: { id: true, name: true } });
    const nameById = new Map(assets.map((a) => [a.id, a.name]));

    return {
      totalMediaBytes: mediaTotal._sum.fileSize ?? 0,
      totalFileBytes: fileTotal._sum.fileSize ?? 0,
      topAssets: topAssetIds
        .filter((id) => nameById.has(id))
        .map((id) => ({ assetId: id, name: nameById.get(id)!, ...byAsset.get(id)! })),
      mediaVolume: mediaDisk,
      filesVolume: filesDisk,
    };
  });
}
