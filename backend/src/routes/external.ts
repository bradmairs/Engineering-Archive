import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { requireApiKey } from "../services/apiKeyAuth.js";

/**
 * Read-only API for other services (SirisAI in particular, via its OpenAPI
 * auto-discovery — see /api/openapi.json) to query the archive. Every route
 * here requires an API key with 'read' scope.
 */
export default async function externalRoutes(app: FastifyInstance) {
  const read = { preHandler: requireApiKey("read") };

  app.get("/api/external/status", read, async () => {
    const [totalMedia, unassignedMedia, needsReview, totalFiles, totalAssets, lastScan] =
      await Promise.all([
        prisma.mediaItem.count(),
        prisma.mediaItem.count({ where: { assetId: null } }),
        prisma.mediaItem.count({ where: { needsReview: true } }),
        prisma.fileDocument.count(),
        prisma.asset.count(),
        prisma.scanRun.findFirst({ orderBy: { startedAt: "desc" } }),
      ]);

    return {
      status: "ok",
      totalMedia,
      unassignedMedia,
      needsReview,
      totalFiles,
      totalAssets,
      lastScan: lastScan
        ? { target: lastScan.target, status: lastScan.status, startedAt: lastScan.startedAt, finishedAt: lastScan.finishedAt }
        : null,
    };
  });

  app.get<{ Querystring: { limit?: string; assetId?: string } }>(
    "/api/external/recent-media",
    read,
    async (req) => {
      const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 20)));
      const items = await prisma.mediaItem.findMany({
        where: req.query.assetId ? { assetId: req.query.assetId } : undefined,
        orderBy: { importedAt: "desc" },
        take: limit,
        select: {
          id: true,
          fileName: true,
          kind: true,
          capturedAt: true,
          importedAt: true,
          locationName: true,
          needsReview: true,
          asset: { select: { id: true, name: true } },
        },
      });
      return { items };
    },
  );

  app.get("/api/external/assets", read, async () => {
    const assets = await prisma.asset.findMany({
      orderBy: { name: "asc" },
      include: {
        assetType: { select: { label: true } },
        _count: { select: { mediaItems: true, fileDocuments: true } },
      },
    });
    return { items: assets };
  });

  app.get<{ Params: { id: string } }>("/api/external/assets/:id", read, async (req, reply) => {
    const asset = await prisma.asset.findUnique({
      where: { id: req.params.id },
      include: {
        assetType: { select: { label: true } },
        mediaItems: {
          orderBy: { capturedAt: "desc" },
          take: 10,
          select: { id: true, fileName: true, kind: true, capturedAt: true },
        },
      },
    });
    if (!asset) return reply.code(404).send({ error: "not found" });
    return asset;
  });
}
