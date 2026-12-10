import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { requireApiKey } from "../services/apiKeyAuth.js";
import { runSearch } from "../services/searchQuery.js";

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
        prisma.mediaItem.count({ where: { deletedAt: null } }),
        prisma.mediaItem.count({ where: { deletedAt: null, assetId: null } }),
        prisma.mediaItem.count({ where: { deletedAt: null, needsReview: true } }),
        prisma.fileDocument.count(),
        prisma.asset.count({ where: { deletedAt: null } }),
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
        where: { deletedAt: null, ...(req.query.assetId ? { assetId: req.query.assetId } : {}) },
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

  // Same search the web UI uses, but authenticated by API key rather than a
  // login session, and trimmed to identifying fields — the full rows carry
  // raw EXIF/IPTC blobs and OCR text a calling service has no use for.
  app.get<{ Querystring: { q?: string } }>("/api/external/search", read, async (req) => {
    const q = req.query.q?.trim();
    if (!q) return { query: "", assets: [], media: [], files: [] };
    const r = await runSearch(q);
    return {
      query: r.query,
      assets: r.assets.map((a) => ({
        id: a.id,
        name: a.name,
        description: a.description,
        assetType: a.assetType?.label ?? null,
      })),
      media: r.media.map((m) => ({
        id: m.id,
        fileName: m.fileName,
        kind: m.kind,
        capturedAt: m.capturedAt,
        locationName: m.locationName,
        asset: m.asset ? { id: m.asset.id, name: m.asset.name } : null,
      })),
      files: r.files.map((f) => ({
        id: f.id,
        fileName: f.fileName,
        category: f.category,
        asset: f.asset ? { id: f.asset.id, name: f.asset.name } : null,
      })),
    };
  });

  app.get("/api/external/assets", read, async () => {
    const assets = await prisma.asset.findMany({
      where: { deletedAt: null },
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
          where: { deletedAt: null },
          orderBy: { capturedAt: "desc" },
          take: 10,
          select: { id: true, fileName: true, kind: true, capturedAt: true },
        },
      },
    });
    if (!asset || asset.deletedAt) return reply.code(404).send({ error: "not found" });
    return asset;
  });
}
