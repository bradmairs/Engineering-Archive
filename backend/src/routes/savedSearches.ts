import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";

export default async function savedSearchRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { scope?: string } }>("/api/saved-searches", async (req) =>
    prisma.savedSearch.findMany({
      where: req.query.scope ? { scope: req.query.scope } : undefined,
      orderBy: { createdAt: "desc" },
    }),
  );

  app.post<{ Body: { name?: string; scope?: string; params?: Record<string, unknown> } }>(
    "/api/saved-searches",
    async (req, reply) => {
      const { scope, params } = req.body;
      const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
      if (!name || typeof scope !== "string" || !scope || !params || typeof params !== "object") {
        reply.code(400).send({ error: "name, scope and params required" });
        return;
      }
      const saved = await prisma.savedSearch.create({
        data: { name, scope, params: JSON.stringify(params) },
      });
      reply.code(201);
      return saved;
    },
  );

  app.delete<{ Params: { id: string } }>("/api/saved-searches/:id", async (req, reply) => {
    const existing = await prisma.savedSearch.findUnique({ where: { id: req.params.id } });
    if (!existing) return reply.code(404).send({ error: "not found" });
    await prisma.savedSearch.delete({ where: { id: existing.id } });
    return reply.code(204).send();
  });
}
