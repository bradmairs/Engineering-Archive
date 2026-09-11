import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";

export default async function statsRoutes(app: FastifyInstance) {
  app.get("/api/stats", async () => {
    const [totalMedia, totalPhotos, totalVideos, unassignedMedia, needsReview, totalFiles, totalAssets, byAssetType] =
      await Promise.all([
        prisma.mediaItem.count(),
        prisma.mediaItem.count({ where: { kind: "PHOTO" } }),
        prisma.mediaItem.count({ where: { kind: "VIDEO" } }),
        prisma.mediaItem.count({ where: { assetId: null } }),
        prisma.mediaItem.count({ where: { needsReview: true } }),
        prisma.fileDocument.count(),
        prisma.asset.count(),
        prisma.assetType.findMany({
          select: { id: true, label: true, color: true, _count: { select: { assets: true } } },
        }),
      ]);

    return {
      totalMedia,
      totalPhotos,
      totalVideos,
      unassignedMedia,
      needsReview,
      totalFiles,
      totalAssets,
      byAssetType,
    };
  });
}
