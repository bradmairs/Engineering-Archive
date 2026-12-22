import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { requireApiKey } from "../services/apiKeyAuth.js";
import { DRAWING_INCLUDE, findDrawings } from "../services/drawingQuery.js";
import { inspectionsDue } from "../services/inspections.js";
import { intParam } from "../utils/paging.js";
import { hideTrashedFile } from "../services/liveFile.js";
import { runSearch } from "../services/searchQuery.js";

type DrawingRow = Awaited<ReturnType<typeof findDrawings>>[number];

/** A drawing as other services see it: register details and links, no internal ids beyond its own and its assets'. */
function drawingSummary(d: DrawingRow) {
  return {
    id: d.id,
    drawingNumber: d.drawingNumber,
    title: d.title,
    revision: d.revision,
    discipline: d.discipline,
    status: d.status,
    drawingDate: d.drawingDate,
    description: d.description,
    location: d.lat !== null && d.lon !== null ? { lat: d.lat, lon: d.lon, address: d.address } : d.address ? { address: d.address } : null,
    assetTypes: d.assetTypes.map((t) => t.label),
    assets: d.assets.map((a) => ({ id: a.id, name: a.name })),
    fileName: d.file?.fileName ?? null,
    set: d.set ? { name: d.set.name, sheet: d.sheetNumber, of: d.set.sheetCount } : null,
  };
}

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
        prisma.fileDocument.count({ where: { deletedAt: null } }),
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
      const limit = intParam(req.query.limit, 20, 1, 100);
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
    if (!q) return { query: "", assets: [], media: [], files: [], drawings: [] };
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
        textMatch: f.textMatch,
        fileName: f.fileName,
        category: f.category,
        asset: f.asset ? { id: f.asset.id, name: f.asset.name } : null,
      })),
      drawings: r.drawings.map((d) => ({
        id: d.id,
        textMatch: d.textMatch,
        drawingNumber: d.drawingNumber,
        title: d.title,
        revision: d.revision,
        assetTypes: d.assetTypes.map((t) => t.label),
        assets: d.assets.map((a) => ({ id: a.id, name: a.name })),
      })),
    };
  });

  app.get("/api/external/assets", read, async () => {
    const assets = await prisma.asset.findMany({
      where: { deletedAt: null },
      orderBy: { name: "asc" },
      include: {
        assetType: { select: { label: true } },
        _count: { select: { mediaItems: { where: { deletedAt: null } }, fileDocuments: { where: { deletedAt: null } } } },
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
        inspections: {
          orderBy: { inspectedAt: "desc" },
          take: 10,
          select: { inspectedAt: true, condition: true, notes: true, createdBy: true },
        },
      },
    });
    if (!asset || asset.deletedAt) return reply.code(404).send({ error: "not found" });
    return asset;
  });

  app.get<{ Querystring: { q?: string; assetId?: string; assetTypeId?: string; discipline?: string; status?: string } }>(
    "/api/external/drawings",
    read,
    async (req) => ({ items: (await findDrawings(req.query)).map(drawingSummary) }),
  );

  app.get<{ Params: { id: string } }>("/api/external/drawings/:id", read, async (req, reply) => {
    const drawing = await prisma.drawing.findUnique({ where: { id: req.params.id }, include: DRAWING_INCLUDE });
    if (!drawing) return reply.code(404).send({ error: "not found" });
    const revisions = drawing.drawingNumber
      ? await prisma.drawing.findMany({
          where: { drawingNumber: drawing.drawingNumber, id: { not: drawing.id } },
          select: { id: true, revision: true, status: true, drawingDate: true },
          orderBy: { revision: "asc" },
        })
      : [];
    const notes = await prisma.drawingPin.findMany({
      where: { drawingId: drawing.id, text: { not: "" } },
      select: { page: true, text: true, resolved: true, createdBy: true },
      orderBy: { createdAt: "asc" },
    });
    return { ...drawingSummary(hideTrashedFile(drawing)), revisions, notes };
  });

  app.get<{ Querystring: { q?: string; assetId?: string; category?: string; limit?: string } }>(
    "/api/external/files",
    read,
    async (req) => {
      const { q, assetId, category } = req.query;
      const term = q?.trim();
      const limit = intParam(req.query.limit, 25, 1, 100);
      const files = await prisma.fileDocument.findMany({
        where: {
          deletedAt: null,
          ...(assetId ? { assetId } : {}),
          ...(category ? { category } : {}),
          ...(term
            ? {
                OR: [
                  { fileName: { contains: term } },
                  { relPath: { contains: term } },
                  { description: { contains: term } },
                  { ocrText: { contains: term } },
                ],
              }
            : {}),
        },
        orderBy: { modifiedAt: "desc" },
        take: limit,
        select: {
          id: true,
          fileName: true,
          relPath: true,
          category: true,
          description: true,
          revisionLabel: true,
          modifiedAt: true,
          asset: { select: { id: true, name: true } },
        },
      });
      return { items: files };
    },
  );

  app.get<{ Params: { id: string } }>("/api/external/media/:id", read, async (req, reply) => {
    const item = await prisma.mediaItem.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        fileName: true,
        relPath: true,
        kind: true,
        capturedAt: true,
        importedAt: true,
        width: true,
        height: true,
        durationSec: true,
        cameraMake: true,
        cameraModel: true,
        gpsLat: true,
        gpsLon: true,
        locationName: true,
        address: true,
        aiDescription: true,
        needsReview: true,
        deletedAt: true,
        asset: { select: { id: true, name: true } },
        tags: { select: { tag: { select: { name: true } } } },
      },
    });
    if (!item || item.deletedAt) return reply.code(404).send({ error: "not found" });
    const { deletedAt: _deleted, tags, ...rest } = item;
    return { ...rest, tags: tags.map((t) => t.tag.name) };
  });

  app.get("/api/external/inspections-due", read, async () => ({
    items: (await inspectionsDue()).map(({ id, name, inspectionIntervalDays, lastInspectedAt, dueAt, overdue }) => ({
      id,
      name,
      inspectionIntervalDays,
      lastInspectedAt,
      dueAt,
      overdue,
    })),
  }));
}
