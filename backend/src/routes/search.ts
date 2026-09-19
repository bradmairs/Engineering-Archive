import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";

const RESULT_LIMIT = 15;

export default async function searchRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { q?: string } }>("/api/search", async (req) => {
    const q = req.query.q?.trim();
    if (!q) return { query: "", assets: [], media: [], files: [] };

    const [assets, media, files] = await Promise.all([
      prisma.asset.findMany({
        where: {
          OR: [{ name: { contains: q } }, { description: { contains: q } }, { address: { contains: q } }],
        },
        include: { assetType: true },
        take: RESULT_LIMIT,
        orderBy: { name: "asc" },
      }),
      prisma.mediaItem.findMany({
        where: {
          OR: [
            { fileName: { contains: q } },
            { relPath: { contains: q } },
            { cameraMake: { contains: q } },
            { cameraModel: { contains: q } },
            { lensModel: { contains: q } },
            { locationName: { contains: q } },
            { address: { contains: q } },
            { asset: { name: { contains: q } } },
            { tags: { some: { tag: { name: { contains: q } } } } },
            // Falls back to a substring match over the full raw EXIF/IPTC/XMP
            // blob so camera settings and other fields not broken out into
            // their own columns (aperture, ISO, GPS processing method, etc.)
            // are still searchable.
            { rawMetadata: { contains: q } },
            // AI-generated scene/equipment description (see aiAnalysis.ts).
            { aiDescription: { contains: q } },
          ],
        },
        include: { asset: { include: { assetType: true } }, tags: { include: { tag: true } } },
        take: RESULT_LIMIT,
        orderBy: { capturedAt: "desc" },
      }),
      prisma.fileDocument.findMany({
        where: {
          OR: [
            { fileName: { contains: q } },
            { relPath: { contains: q } },
            { category: { contains: q } },
            { description: { contains: q } },
            { asset: { name: { contains: q } } },
            // Best-effort OCR text (see services/ocr.ts) — lets a search
            // match text that's actually inside a scanned drawing/PDF, not
            // just its filename.
            { ocrText: { contains: q } },
          ],
        },
        include: { asset: true },
        take: RESULT_LIMIT,
        orderBy: { modifiedAt: "desc" },
      }),
    ]);

    return { query: q, assets, media, files };
  });
}
