import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
import { emptyTrash, purgeAsset, purgeFileDocument, purgeMediaItem } from "../services/trash.js";

/**
 * Admin-only trash management. Soft-deleted media items and assets stay
 * recoverable here for config.trashRetentionDays before the scan-scheduled
 * purge (services/trash.ts) removes them for good.
 */
export default async function trashRoutes(app: FastifyInstance) {
  app.get("/api/trash", async () => {
    const [media, assets, files] = await Promise.all([
      prisma.mediaItem.findMany({
        where: { deletedAt: { not: null } },
        orderBy: { deletedAt: "desc" },
        select: { id: true, fileName: true, relPath: true, kind: true, deletedAt: true },
      }),
      prisma.asset.findMany({
        where: { deletedAt: { not: null } },
        orderBy: { deletedAt: "desc" },
        select: { id: true, name: true, deletedAt: true },
      }),
      prisma.fileDocument.findMany({
        where: { deletedAt: { not: null } },
        orderBy: { deletedAt: "desc" },
        select: { id: true, fileName: true, relPath: true, category: true, deletedAt: true },
      }),
    ]);
    return { media, assets, files, retentionDays: config.trashRetentionDays };
  });

  app.delete("/api/trash", async (req) => {
    const result = await emptyTrash();
    await logAction(req, "trash.empty", "Trash", "all", result);
    return result;
  });

  app.post<{ Params: { id: string } }>("/api/trash/media/:id/restore", async (req, reply) => {
    const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id } });
    if (!item || !item.deletedAt) return reply.code(404).send({ error: "not found" });
    await prisma.mediaItem.update({ where: { id: item.id }, data: { deletedAt: null } });
    await logAction(req, "media.restore", "MediaItem", item.id, { fileName: item.fileName });
    return reply.code(204).send();
  });

  app.delete<{ Params: { id: string } }>("/api/trash/media/:id", async (req, reply) => {
    const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id } });
    if (!item || !item.deletedAt) return reply.code(404).send({ error: "not found" });
    await purgeMediaItem(item);
    await logAction(req, "media.purge", "MediaItem", item.id, { fileName: item.fileName });
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string } }>("/api/trash/assets/:id/restore", async (req, reply) => {
    const asset = await prisma.asset.findUnique({ where: { id: req.params.id } });
    if (!asset || !asset.deletedAt) return reply.code(404).send({ error: "not found" });
    await prisma.asset.update({ where: { id: asset.id }, data: { deletedAt: null } });
    await logAction(req, "asset.restore", "Asset", asset.id, { name: asset.name });
    return reply.code(204).send();
  });

  app.delete<{ Params: { id: string } }>("/api/trash/assets/:id", async (req, reply) => {
    const asset = await prisma.asset.findUnique({ where: { id: req.params.id } });
    if (!asset || !asset.deletedAt) return reply.code(404).send({ error: "not found" });
    await purgeAsset(asset.id);
    await logAction(req, "asset.purge", "Asset", asset.id, { name: asset.name });
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string } }>("/api/trash/files/:id/restore", async (req, reply) => {
    const item = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
    if (!item || !item.deletedAt) return reply.code(404).send({ error: "not found" });
    await prisma.fileDocument.update({ where: { id: item.id }, data: { deletedAt: null } });
    await logAction(req, "file.restore", "FileDocument", item.id, { relPath: item.relPath });
    return reply.code(204).send();
  });

  app.delete<{ Params: { id: string } }>("/api/trash/files/:id", async (req, reply) => {
    const item = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
    if (!item || !item.deletedAt) return reply.code(404).send({ error: "not found" });
    try {
      await purgeFileDocument(item);
    } catch (err) {
      return reply.code(500).send({ error: `Couldn't delete the file: ${(err as Error).message}` });
    }
    await logAction(req, "file.purge", "FileDocument", item.id, { relPath: item.relPath });
    return reply.code(204).send();
  });
}
