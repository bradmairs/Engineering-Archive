import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";

export default async function tagRoutes(app: FastifyInstance) {
  app.get("/api/tags", async () => {
    const tags = await prisma.tag.findMany({
      orderBy: { name: "asc" },
      include: { _count: { select: { media: true } } },
    });
    return tags;
  });
}
