import { createReadStream } from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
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

  app.patch<{ Params: { id: string }; Body: { assetId?: string | null; category?: string; description?: string } }>(
    "/api/files/:id",
    async (req, reply) => {
      const existing = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
      if (!existing) return reply.code(404).send({ error: "not found" });
      return prisma.fileDocument.update({ where: { id: req.params.id }, data: req.body });
    },
  );

  app.get<{ Params: { id: string } }>("/api/files/:id/download", async (req, reply) => {
    const item = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
    if (!item) return reply.code(404).send();
    const abs = path.join(config.filesRoot, item.relPath);
    reply.header("Content-Type", mimeForExt(path.extname(item.relPath)));
    reply.header("Content-Disposition", `attachment; filename="${item.fileName}"`);
    return reply.send(createReadStream(abs));
  });
}
