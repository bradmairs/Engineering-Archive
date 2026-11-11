import { createReadStream } from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { requireApiKey } from "../services/apiKeyAuth.js";
import { runSearch } from "../services/searchQuery.js";
import { searchStandardsText } from "../services/standardsSearch.js";
import { parseRulesText } from "../services/standardsRules.js";
import { contentDisposition } from "../utils/contentDisposition.js";
import { mimeForExt } from "../utils/mime.js";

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
      },
    });
    if (!asset || asset.deletedAt) return reply.code(404).send({ error: "not found" });
    return asset;
  });

  // Engineering standards/specification profiles — fetched live at review
  // time by the Siris Engineering Reviewer app instead of it bundling its
  // own copies. `slug` (not the internal cuid) is the public identifier,
  // and doubles as the `id` field in the Profile shape Reviewer expects.
  app.get("/api/external/standards", read, async () => {
    const profiles = await prisma.standardsProfile.findMany({
      orderBy: { name: "asc" },
      select: { slug: true, name: true, category: true, jurisdiction: true, extendsSlug: true, abstract: true },
    });
    return {
      items: profiles.map((p) => ({
        slug: p.slug,
        name: p.name,
        category: p.category,
        jurisdiction: p.jurisdiction,
        extends: p.extendsSlug,
        abstract: p.abstract,
      })),
    };
  });

  // Page-level full-text search across every standards document, for the
  // Reviewer to cite "where it says that". Separate path (not
  // /standards/search) so it can never shadow a profile slug.
  app.get<{ Querystring: { q?: string; limit?: string } }>("/api/external/standards-search", read, async (req) =>
    searchStandardsText(req.query.q ?? "", Number(req.query.limit ?? 20)),
  );

  app.get<{ Params: { slug: string } }>("/api/external/standards/:slug", read, async (req, reply) => {
    const profile = await prisma.standardsProfile.findUnique({ where: { slug: req.params.slug } });
    if (!profile) return reply.code(404).send({ error: "not found" });

    let rules;
    try {
      rules = parseRulesText(profile.rulesYaml);
    } catch (err) {
      return reply.code(500).send({ error: `Stored rules for '${profile.slug}' are invalid: ${(err as Error).message}` });
    }

    return {
      id: profile.slug,
      name: profile.name,
      description: profile.description,
      extends: profile.extendsSlug,
      abstract: profile.abstract,
      rules,
    };
  });

  app.get<{ Params: { slug: string } }>(
    "/api/external/standards/:slug/documents",
    read,
    async (req, reply) => {
      const profile = await prisma.standardsProfile.findUnique({ where: { slug: req.params.slug } });
      if (!profile) return reply.code(404).send({ error: "not found" });
      const documents = await prisma.standardsDocument.findMany({
        where: { profileId: profile.id },
        orderBy: { uploadedAt: "desc" },
        select: { id: true, filename: true, description: true, fileSize: true, mimeType: true },
      });
      return { items: documents };
    },
  );

  app.get<{ Params: { slug: string; docId: string } }>(
    "/api/external/standards/:slug/documents/:docId",
    read,
    async (req, reply) => {
      const profile = await prisma.standardsProfile.findUnique({ where: { slug: req.params.slug } });
      if (!profile) return reply.code(404).send();
      const doc = await prisma.standardsDocument.findUnique({ where: { id: req.params.docId } });
      if (!doc || doc.profileId !== profile.id) return reply.code(404).send();

      const abs = path.join(config.standardsDocsDir, doc.storagePath);
      reply.header("Content-Type", doc.mimeType || mimeForExt(path.extname(doc.filename)));
      reply.header("Content-Disposition", contentDisposition("attachment", doc.filename));
      return reply.send(createReadStream(abs));
    },
  );
}
