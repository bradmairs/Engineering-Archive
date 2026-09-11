import { createReadStream } from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { mimeForExt } from "../utils/mime.js";

interface ListQuery {
  assetId?: string;
  assetTypeId?: string;
  kind?: "PHOTO" | "VIDEO";
  tag?: string;
  from?: string;
  to?: string;
  q?: string;
  unassigned?: string;
  needsReview?: string;
  page?: string;
  pageSize?: string;
}

export default async function mediaRoutes(app: FastifyInstance) {
  app.get<{ Querystring: ListQuery }>("/api/media", async (req) => {
    const { assetId, assetTypeId, kind, tag, from, to, q, unassigned, needsReview } = req.query;
    const page = Math.max(1, Number(req.query.page ?? 1));
    const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize ?? 60)));

    const where: Record<string, unknown> = {};
    if (assetId) where.assetId = assetId;
    if (unassigned === "true") where.assetId = null;
    if (needsReview === "true") where.needsReview = true;
    if (kind) where.kind = kind;
    if (assetTypeId) where.asset = { assetTypeId };
    if (tag) where.tags = { some: { tag: { name: tag } } };
    if (q) where.fileName = { contains: q };
    if (from || to) {
      where.capturedAt = {
        ...(from ? { gte: new Date(from) } : {}),
        ...(to ? { lte: new Date(to) } : {}),
      };
    }

    const [items, total] = await Promise.all([
      prisma.mediaItem.findMany({
        where,
        orderBy: { capturedAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { asset: { include: { assetType: true } }, tags: { include: { tag: true } } },
      }),
      prisma.mediaItem.count({ where }),
    ]);

    return { items, total, page, pageSize };
  });

  app.get<{ Params: { id: string } }>("/api/media/:id", async (req, reply) => {
    const item = await prisma.mediaItem.findUnique({
      where: { id: req.params.id },
      include: { asset: { include: { assetType: true } }, tags: { include: { tag: true } } },
    });
    if (!item) return reply.code(404).send({ error: "not found" });
    return item;
  });

  app.patch<{ Params: { id: string }; Body: { assetId?: string | null; needsReview?: boolean; tagNames?: string[] } }>(
    "/api/media/:id",
    async (req, reply) => {
      const { assetId, needsReview, tagNames } = req.body;
      const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id } });
      if (!item) return reply.code(404).send({ error: "not found" });

      await prisma.mediaItem.update({
        where: { id: req.params.id },
        data: {
          ...(assetId !== undefined ? { assetId } : {}),
          ...(needsReview !== undefined ? { needsReview } : {}),
        },
      });

      if (tagNames) {
        await prisma.mediaTag.deleteMany({ where: { mediaItemId: req.params.id } });
        for (const name of tagNames) {
          const tag = await prisma.tag.upsert({ where: { name }, create: { name }, update: {} });
          await prisma.mediaTag.create({ data: { mediaItemId: req.params.id, tagId: tag.id } });
        }
      }

      return prisma.mediaItem.findUnique({
        where: { id: req.params.id },
        include: { asset: { include: { assetType: true } }, tags: { include: { tag: true } } },
      });
    },
  );

  app.get<{ Params: { id: string } }>("/api/media/:id/thumbnail", async (req, reply) => {
    const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id } });
    if (!item?.thumbnailPath) return reply.code(404).send();
    const abs = path.join(config.thumbnailDir, item.thumbnailPath);
    reply.header("Content-Type", "image/jpeg");
    reply.header("Cache-Control", "public, max-age=86400");
    return reply.send(createReadStream(abs));
  });

  app.get<{ Params: { id: string } }>("/api/media/:id/original", async (req, reply) => {
    const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id } });
    if (!item) return reply.code(404).send();
    const abs = path.join(config.mediaRoot, item.relPath);
    reply.header("Content-Type", mimeForExt(path.extname(item.relPath)));
    reply.header("Content-Disposition", `inline; filename="${item.fileName}"`);
    return reply.send(createReadStream(abs));
  });
}
