import fs from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";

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
        select: { id: true, label: true, color: true, _count: { select: { assets: true } } },
      }),
      prisma.mediaItem.count({ where: { deletedAt: null, aiAnalyzedAt: { not: null } } }),
      prisma.mediaItem.count({ where: { deletedAt: null, aiSuggestedName: { not: null } } }),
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
    };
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
