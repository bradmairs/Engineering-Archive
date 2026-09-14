import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";

interface Query {
  targetType?: string;
  targetId?: string;
  page?: string;
  pageSize?: string;
}

export default async function auditLogRoutes(app: FastifyInstance) {
  app.get<{ Querystring: Query }>("/api/audit-log", async (req) => {
    const { targetType, targetId } = req.query;
    const page = Math.max(1, Number(req.query.page ?? 1));
    const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize ?? 50)));

    const where: Record<string, unknown> = {};
    if (targetType) where.targetType = targetType;
    if (targetId) where.targetId = targetId;

    const [items, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.auditLog.count({ where }),
    ]);

    return { items, total, page, pageSize };
  });
}
