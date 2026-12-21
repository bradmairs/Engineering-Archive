import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { startScan } from "../services/scanner.js";

export default async function scanRoutes(app: FastifyInstance) {
  app.post<{ Body: { target?: "MEDIA" | "FILES"; allowMassRemoval?: boolean } }>("/api/scan", async (req, reply) => {
    const target = req.body?.target ?? "MEDIA";
    if (target !== "MEDIA" && target !== "FILES") return reply.code(400).send({ error: "target must be MEDIA or FILES" });
    try {
      const id = await startScan(target, { allowMassRemoval: req.body?.allowMassRemoval === true });
      return reply.code(202).send({ id });
    } catch (err) {
      return reply.code(409).send({ error: String((err as Error).message) });
    }
  });

  app.get("/api/scan", async () => {
    return prisma.scanRun.findMany({ orderBy: { startedAt: "desc" }, take: 20 });
  });

  app.get<{ Params: { id: string } }>("/api/scan/:id", async (req, reply) => {
    const run = await prisma.scanRun.findUnique({ where: { id: req.params.id } });
    if (!run) return reply.code(404).send({ error: "not found" });
    return run;
  });
}
