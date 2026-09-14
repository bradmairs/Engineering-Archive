import { createReadStream } from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
import { mimeForExt } from "../utils/mime.js";

interface ListQuery {
  assetId?: string;
  category?: string;
  q?: string;
  unassigned?: string;
  page?: string;
  pageSize?: string;
}

export default async function fileRoutes(app: FastifyInstance) {
  app.get<{ Querystring: ListQuery }>("/api/files", async (req) => {
    const { assetId, category, q, unassigned } = req.query;
    const page = Math.max(1, Number(req.query.page ?? 1));
    const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize ?? 60)));

    const where: Record<string, unknown> = {};
    if (assetId) where.assetId = assetId;
    if (unassigned === "true") where.assetId = null;
    if (category) where.category = category;
    if (q) where.fileName = { contains: q };

    const [items, total] = await Promise.all([
      prisma.fileDocument.findMany({
        where,
        orderBy: { modifiedAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { asset: true },
      }),
      prisma.fileDocument.count({ where }),
    ]);

    return { items, total, page, pageSize };
  });

  app.patch<{
    Params: { id: string };
    Body: { assetId?: string | null; category?: string; description?: string; revisionLabel?: string | null };
  }>("/api/files/:id", async (req, reply) => {
    const existing = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
    if (!existing) return reply.code(404).send({ error: "not found" });
    const updated = await prisma.fileDocument.update({ where: { id: req.params.id }, data: req.body });
    if (req.body.assetId !== undefined && req.body.assetId !== existing.assetId) {
      await logAction(req, "file.reassign", "FileDocument", existing.id, {
        fileName: existing.fileName,
        fromAssetId: existing.assetId,
        toAssetId: req.body.assetId,
      });
    }
    return updated;
  });

  /**
   * Returns every document in the same revision group as :id (the root
   * document plus every document pointing at it), oldest first. A document
   * with no revisions of its own and no revisionOfId is just itself.
   */
  app.get<{ Params: { id: string } }>("/api/files/:id/revisions", async (req, reply) => {
    const doc = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
    if (!doc) return reply.code(404).send({ error: "not found" });
    const rootId = doc.revisionOfId ?? doc.id;
    const group = await prisma.fileDocument.findMany({
      where: { OR: [{ id: rootId }, { revisionOfId: rootId }] },
      orderBy: { importedAt: "asc" },
    });
    return group;
  });

  /** Marks :id as a revision of `rootId` (resolved to its true root if `rootId` is itself a revision). */
  app.post<{ Params: { id: string }; Body: { rootId?: string } }>(
    "/api/files/:id/link-revision",
    async (req, reply) => {
      const doc = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
      if (!doc) return reply.code(404).send({ error: "not found" });
      if (!req.body.rootId) return reply.code(400).send({ error: "rootId required" });
      if (req.body.rootId === doc.id) return reply.code(400).send({ error: "a document can't be a revision of itself" });

      const target = await prisma.fileDocument.findUnique({ where: { id: req.body.rootId } });
      if (!target) return reply.code(404).send({ error: "target document not found" });
      const rootId = target.revisionOfId ?? target.id;

      // This doc may already be a root with revisions of its own — reparent
      // those onto the new root too, so the group stays flat.
      await prisma.fileDocument.updateMany({ where: { revisionOfId: doc.id }, data: { revisionOfId: rootId } });
      const updated = await prisma.fileDocument.update({
        where: { id: doc.id },
        data: { revisionOfId: rootId },
      });

      await logAction(req, "file.link-revision", "FileDocument", doc.id, {
        fileName: doc.fileName,
        rootId,
      });
      return updated;
    },
  );

  /** Removes :id from its revision group — it becomes its own standalone document again. */
  app.delete<{ Params: { id: string } }>("/api/files/:id/link-revision", async (req, reply) => {
    const doc = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
    if (!doc) return reply.code(404).send({ error: "not found" });
    const updated = await prisma.fileDocument.update({ where: { id: doc.id }, data: { revisionOfId: null } });
    await logAction(req, "file.unlink-revision", "FileDocument", doc.id, { fileName: doc.fileName });
    return updated;
  });

  app.get<{ Params: { id: string } }>("/api/files/:id/download", async (req, reply) => {
    const item = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
    if (!item) return reply.code(404).send();
    const abs = path.join(config.filesRoot, item.relPath);
    reply.header("Content-Type", mimeForExt(path.extname(item.relPath)));
    reply.header("Content-Disposition", `attachment; filename="${item.fileName}"`);
    return reply.send(createReadStream(abs));
  });
}
