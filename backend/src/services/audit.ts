import type { FastifyRequest } from "fastify";
import { prisma } from "../db.js";

/**
 * Records one audit-log row. Best-effort (never throws) so a logging
 * failure can't block the actual mutation it's describing.
 */
export async function logAction(
  request: FastifyRequest,
  action: string,
  targetType: string,
  targetId?: string | null,
  detail?: Record<string, unknown>,
) {
  await prisma.auditLog
    .create({
      data: {
        userId: request.user?.id ?? null,
        username: request.user?.username ?? "unknown",
        action,
        targetType,
        targetId: targetId ?? null,
        detail: detail ? JSON.stringify(detail) : null,
      },
    })
    .catch(() => undefined);
}
