import path from "node:path";
import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { liveFile } from "../services/liveFile.js";
import { sendDiskFile } from "../utils/sendFile.js";
import { mimeForExt, playableMime } from "../utils/mime.js";
import { contentDisposition } from "../utils/contentDisposition.js";

/**
 * Unauthenticated routes that serve the content behind a guest share link
 * (see routes/shareLinks.ts for the admin side that creates/revokes them).
 * Everything here is looked up by an unguessable token alone — no session,
 * no API key — so every handler re-checks the link exists, hasn't expired,
 * and (for media/files) actually belongs to the shared asset before serving
 * anything.
 */
export default async function publicShareRoutes(app: FastifyInstance) {
  async function loadLink(token: string) {
    const link = await prisma.shareLink.findUnique({ where: { token } });
    if (!link || link.expiresAt < new Date()) return null;
    return link;
  }

  app.get<{ Params: { token: string } }>("/api/public/share/:token", async (req, reply) => {
    const link = await loadLink(req.params.token);
    if (!link) return reply.code(404).send({ error: "This link is invalid or has expired." });

    if (link.kind === "report") {
      const report = await prisma.siteVisitReport.findUnique({ where: { id: link.reportId! } });
      if (!report) return reply.code(404).send({ error: "This link is invalid or has expired." });
      return {
        kind: "report",
        expiresAt: link.expiresAt,
        report: {
          title: report.title,
          notes: report.notes,
          fromDate: report.fromDate,
          toDate: report.toDate,
          photoCount: report.photoCount,
          createdAt: report.createdAt,
        },
      };
    }

    const asset = await prisma.asset.findUnique({
      where: { id: link.assetId! },
      include: {
        assetType: { select: { label: true } },
        mediaItems: {
          where: { deletedAt: null },
          orderBy: { capturedAt: "desc" },
          select: { id: true, fileName: true, kind: true, capturedAt: true, thumbnailPath: true },
        },
        fileDocuments: { where: { deletedAt: null }, select: { id: true, fileName: true, category: true, fileSize: true } },
      },
    });
    if (!asset || asset.deletedAt) return reply.code(404).send({ error: "This link is invalid or has expired." });

    return {
      kind: "asset",
      expiresAt: link.expiresAt,
      asset: {
        name: asset.name,
        type: asset.assetType?.label ?? null,
        description: asset.description,
        address: asset.address,
      },
      media: asset.mediaItems.map((m) => ({
        id: m.id,
        fileName: m.fileName,
        kind: m.kind,
        capturedAt: m.capturedAt,
        hasThumbnail: !!m.thumbnailPath,
      })),
      files: asset.fileDocuments,
    };
  });

  app.get<{ Params: { token: string } }>("/api/public/share/:token/report.pdf", async (req, reply) => {
    const link = await loadLink(req.params.token);
    if (!link || link.kind !== "report") return reply.code(404).send({ error: "This link is invalid or has expired." });
    const report = await prisma.siteVisitReport.findUnique({ where: { id: link.reportId! } });
    if (!report) return reply.code(404).send({ error: "This link is invalid or has expired." });

    return sendDiskFile(req, reply, path.join(config.reportsDir, report.fileName), {
      contentType: "application/pdf",
      disposition: contentDisposition("inline", `${report.title}.pdf`),
    });
  });

  /** Verifies the given media item is (a) not soft-deleted and (b) actually part of the shared asset. */
  async function loadSharedMedia(token: string, mediaId: string) {
    const link = await loadLink(token);
    if (!link || link.kind !== "asset") return null;
    const item = await prisma.mediaItem.findUnique({ where: { id: mediaId } });
    if (!item || item.deletedAt || item.assetId !== link.assetId) return null;
    return item;
  }

  app.get<{ Params: { token: string; mediaId: string } }>(
    "/api/public/share/:token/media/:mediaId/thumbnail",
    { config: { rateLimit: false } },
    async (req, reply) => {
      const item = await loadSharedMedia(req.params.token, req.params.mediaId);
      if (!item?.thumbnailPath) return reply.code(404).send();
      return sendDiskFile(req, reply, path.join(config.thumbnailDir, item.thumbnailPath), {
        contentType: "image/jpeg",
        cacheControl: "private, max-age=86400",
      });
    },
  );

  app.get<{ Params: { token: string; mediaId: string } }>(
    "/api/public/share/:token/media/:mediaId/original",
    async (req, reply) => {
      const item = await loadSharedMedia(req.params.token, req.params.mediaId);
      if (!item) return reply.code(404).send();
      return sendDiskFile(req, reply, path.join(config.mediaRoot, item.relPath), {
        contentType: playableMime(path.extname(item.relPath)),
        disposition: contentDisposition("inline", item.fileName),
      });
    },
  );

  app.get<{ Params: { token: string; fileId: string } }>(
    "/api/public/share/:token/files/:fileId/download",
    async (req, reply) => {
      const link = await loadLink(req.params.token);
      if (!link || link.kind !== "asset") return reply.code(404).send();
      const doc = await liveFile(req.params.fileId);
      if (!doc || doc.assetId !== link.assetId) return reply.code(404).send();

      return sendDiskFile(req, reply, path.join(config.filesRoot, doc.relPath), {
        contentType: mimeForExt(path.extname(doc.relPath)),
        disposition: contentDisposition("attachment", doc.fileName),
      });
    },
  );
}
