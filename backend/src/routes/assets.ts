import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";

interface AssetBody {
  name: string;
  assetTypeId?: string | null;
  description?: string | null;
  lat?: number | null;
  lon?: number | null;
  address?: string | null;
  parentId?: string | null;
}

export default async function assetRoutes(app: FastifyInstance) {
  app.get("/api/assets", async (req) => {
    const { assetTypeId } = req.query as { assetTypeId?: string };
    const assets = await prisma.asset.findMany({
      where: assetTypeId ? { assetTypeId } : undefined,
      include: {
        assetType: true,
        _count: { select: { mediaItems: true, fileDocuments: true, children: true } },
      },
      orderBy: { name: "asc" },
    });
    return assets;
  });

  app.get<{ Params: { id: string } }>("/api/assets/:id", async (req, reply) => {
    const asset = await prisma.asset.findUnique({
      where: { id: req.params.id },
      include: { assetType: true, parent: true, children: true },
    });
    if (!asset) return reply.code(404).send({ error: "not found" });
    return asset;
  });

  app.post<{ Body: AssetBody }>("/api/assets", async (req, reply) => {
    const asset = await prisma.asset.create({ data: req.body });
    return reply.code(201).send(asset);
  });

  app.patch<{ Params: { id: string }; Body: Partial<AssetBody> }>(
    "/api/assets/:id",
    async (req, reply) => {
      const asset = await prisma.asset.findUnique({ where: { id: req.params.id } });
      if (!asset) return reply.code(404).send({ error: "not found" });
      return prisma.asset.update({ where: { id: req.params.id }, data: req.body });
    },
  );

  app.delete<{ Params: { id: string } }>("/api/assets/:id", async (req, reply) => {
    const asset = await prisma.asset.findUnique({ where: { id: req.params.id } });
    if (!asset) return reply.code(404).send({ error: "not found" });
    await prisma.asset.delete({ where: { id: req.params.id } });
    return reply.code(204).send();
  });

  app.get("/api/asset-types", async () => prisma.assetType.findMany({ orderBy: { label: "asc" } }));

  app.post<{ Body: { key: string; label: string; icon?: string; color?: string } }>(
    "/api/asset-types",
    async (req, reply) => {
      const assetType = await prisma.assetType.create({ data: req.body });
      return reply.code(201).send(assetType);
    },
  );

  app.patch<{ Params: { id: string }; Body: Partial<{ key: string; label: string; icon: string; color: string }> }>(
    "/api/asset-types/:id",
    async (req, reply) => {
      const existing = await prisma.assetType.findUnique({ where: { id: req.params.id } });
      if (!existing) return reply.code(404).send({ error: "not found" });
      return prisma.assetType.update({ where: { id: req.params.id }, data: req.body });
    },
  );

  app.delete<{ Params: { id: string } }>("/api/asset-types/:id", async (req, reply) => {
    const existing = await prisma.assetType.findUnique({ where: { id: req.params.id } });
    if (!existing) return reply.code(404).send({ error: "not found" });
    await prisma.assetType.delete({ where: { id: req.params.id } });
    return reply.code(204).send();
  });
}
