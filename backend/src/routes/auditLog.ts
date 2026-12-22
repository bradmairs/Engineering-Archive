import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { parsePaging } from "../utils/paging.js";

interface Query {
  targetType?: string;
  targetId?: string;
  page?: string;
  pageSize?: string;
}

export default async function auditLogRoutes(app: FastifyInstance) {
  app.get<{ Querystring: Query }>("/api/audit-log", async (req) => {
    const { targetType, targetId } = req.query;
    const { page, pageSize, skip, take } = parsePaging(req.query, 50);

    const where: Record<string, unknown> = {};
    if (targetType) where.targetType = targetType;
    if (targetId) where.targetId = targetId;

    const [items, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take,
      }),
      prisma.auditLog.count({ where }),
    ]);

    return { items, total, page, pageSize };
  });
}
