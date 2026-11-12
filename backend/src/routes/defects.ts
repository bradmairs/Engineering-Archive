import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";

export const DEFECT_SEVERITIES = ["low", "medium", "high", "critical"] as const;
export const DEFECT_STATUSES = ["open", "monitoring", "fixed"] as const;

interface DefectBody {
  title?: string;
  description?: string | null;
  severity?: string;
  status?: string;
  assetId?: string | null;
  mediaItemId?: string | null;
  lat?: number | null;
  lon?: number | null;
}

const INCLUDE = {
  asset: { select: { id: true, name: true } },
  mediaItem: { select: { id: true, fileName: true, thumbnailPath: true, capturedAt: true } },
} as const;

function validate(body: DefectBody, creating: boolean): string | null {
  if (creating || body.title !== undefined) {
    if (typeof body.title !== "string" || !body.title.trim()) return "title is required";
  }
  if (body.description !== undefined && body.description !== null && typeof body.description !== "string") {
    return "description must be a string";
  }
  if (body.severity !== undefined && !DEFECT_SEVERITIES.includes(body.severity as never)) {
    return `severity must be one of ${DEFECT_SEVERITIES.join(", ")}`;
  }
  if (body.status !== undefined && !DEFECT_STATUSES.includes(body.status as never)) {
    return `status must be one of ${DEFECT_STATUSES.join(", ")}`;
  }
  for (const [key, max] of [["lat", 90], ["lon", 180]] as const) {
    const v = body[key];
    if (v !== undefined && v !== null && (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > max)) {
      return `${key} must be a valid coordinate`;
    }
  }
  return null;
}

/**
 * Defects/issues observed on assets — usually logged from a site photo.
 * Status flow: open → monitoring → fixed (resolvedAt is stamped on fixed and
 * cleared if it's reopened). Viewers can read; writes are admin-only via the
 * protected group's blockViewerWrites.
 */
export default async function defectRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { assetId?: string; mediaItemId?: string; status?: string } }>(
    "/api/defects",
    async (req) => {
      const { assetId, mediaItemId, status } = req.query;
      const statuses = status?.split(",").filter((s) => DEFECT_STATUSES.includes(s as never));
      return prisma.defect.findMany({
        where: {
          ...(assetId ? { assetId } : {}),
          ...(mediaItemId ? { mediaItemId } : {}),
          ...(statuses?.length ? { status: { in: statuses } } : {}),
        },
        include: INCLUDE,
        orderBy: [{ createdAt: "desc" }],
        take: 1000,
      });
    },
  );

  app.post<{ Body: DefectBody }>("/api/defects", async (req, reply) => {
    const body = req.body ?? {};
    const error = validate(body, true);
    if (error) return reply.code(400).send({ error });

    let assetId = body.assetId ?? null;
    let lat = body.lat ?? null;
    let lon = body.lon ?? null;
    if (body.mediaItemId) {
      const media = await prisma.mediaItem.findFirst({ where: { id: body.mediaItemId, deletedAt: null } });
      if (!media) return reply.code(400).send({ error: "photo not found" });
      // Default to the photo's asset and location — that's why it's logged from a photo.
      if (body.assetId === undefined) assetId = media.assetId;
      if (body.lat === undefined && body.lon === undefined) {
        lat = media.gpsLat;
        lon = media.gpsLon;
      }
    }
    if (assetId && !(await prisma.asset.findFirst({ where: { id: assetId, deletedAt: null } }))) {
      return reply.code(400).send({ error: "asset not found" });
    }

    const status = body.status ?? "open";
    const defect = await prisma.defect.create({
      data: {
        title: body.title!.trim().slice(0, 200),
        description: body.description?.trim() || null,
        severity: body.severity ?? "medium",
        status,
        assetId,
        mediaItemId: body.mediaItemId || null,
        lat,
        lon,
        resolvedAt: status === "fixed" ? new Date() : null,
        createdBy: req.user?.username,
      },
      include: INCLUDE,
    });
    await logAction(req, "defect.create", "Defect", defect.id, { title: defect.title, assetId });
    return reply.code(201).send(defect);
  });

  app.patch<{ Params: { id: string }; Body: DefectBody }>("/api/defects/:id", async (req, reply) => {
    const existing = await prisma.defect.findUnique({ where: { id: req.params.id } });
    if (!existing) return reply.code(404).send({ error: "not found" });
    const body = req.body ?? {};
    const error = validate(body, false);
    if (error) return reply.code(400).send({ error });
    if (body.assetId && !(await prisma.asset.findFirst({ where: { id: body.assetId, deletedAt: null } }))) {
      return reply.code(400).send({ error: "asset not found" });
    }

    const statusChanged = body.status !== undefined && body.status !== existing.status;
    const updated = await prisma.defect.update({
      where: { id: existing.id },
      data: {
        title: body.title?.trim().slice(0, 200),
        description: body.description === undefined ? undefined : body.description?.trim() || null,
        severity: body.severity,
        status: body.status,
        assetId: body.assetId,
        lat: body.lat,
        lon: body.lon,
        ...(statusChanged ? { resolvedAt: body.status === "fixed" ? new Date() : null } : {}),
      },
      include: INCLUDE,
    });
    await logAction(req, statusChanged ? "defect.status" : "defect.update", "Defect", existing.id, {
      title: updated.title,
      ...(statusChanged ? { from: existing.status, to: updated.status } : {}),
    });
    return updated;
  });

  app.delete<{ Params: { id: string } }>("/api/defects/:id", async (req, reply) => {
    const existing = await prisma.defect.findUnique({ where: { id: req.params.id } });
    if (!existing) return reply.code(404).send({ error: "not found" });
    await prisma.defect.delete({ where: { id: existing.id } });
    await logAction(req, "defect.delete", "Defect", existing.id, { title: existing.title });
    return reply.code(204).send();
  });
}
