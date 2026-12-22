import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
import { syncLastInspected } from "../services/inspections.js";
import { HttpError } from "../utils/httpError.js";
import { parseDate } from "../utils/validate.js";

const INCLUDE = {
  media: { where: { deletedAt: null }, select: { id: true, fileName: true, kind: true, thumbnailPath: true, capturedAt: true }, orderBy: { capturedAt: "asc" } },
} as const;

/** The checked, given fields of an inspection. Photos have to be this asset's own. */
export async function parseInspection(body: Record<string, unknown>, assetId: string) {
  const data: { inspectedAt?: Date; condition?: number | null; notes?: string | null; mediaIds?: string[] } = {};

  const date = parseDate(body.inspectedAt, "inspectedAt");
  if (!date.ok) throw new HttpError(400, date.error);
  // A day's grace: "today" can already be tomorrow by the server's clock.
  if (date.value && date.value.getTime() > Date.now() + 86_400_000) throw new HttpError(400, "An inspection can't be in the future");
  data.inspectedAt = date.value;

  if (body.condition !== undefined) {
    const c = body.condition;
    if (c !== null && (typeof c !== "number" || !Number.isInteger(c) || c < 1 || c > 5)) {
      throw new HttpError(400, "condition must be 1 (very good) to 5 (very poor)");
    }
    data.condition = c as number | null;
  }
  if (body.notes !== undefined) {
    if (body.notes !== null && typeof body.notes !== "string") throw new HttpError(400, "notes must be text");
    data.notes = (body.notes as string | null)?.trim().slice(0, 10_000) || null;
  }
  if (body.mediaIds !== undefined) {
    const ids = body.mediaIds;
    if (!Array.isArray(ids) || ids.length > 100 || ids.some((id) => typeof id !== "string")) throw new HttpError(400, "mediaIds must be a list of up to 100 ids");
    const unique = [...new Set(ids as string[])];
    const found = await prisma.mediaItem.count({ where: { id: { in: unique }, assetId, deletedAt: null } });
    if (found !== unique.length) throw new HttpError(400, "One of the photos isn't this asset's any more");
    data.mediaIds = unique;
  }
  return data;
}

/** An asset's inspection history: dated records with a condition rating, notes and photos. */
export default async function inspectionRoutes(app: FastifyInstance) {
  async function liveAsset(id: string) {
    const asset = await prisma.asset.findFirst({ where: { id, deletedAt: null }, select: { id: true, name: true } });
    if (!asset) throw new HttpError(404, "not found");
    return asset;
  }
  async function find(id: string) {
    const inspection = await prisma.inspection.findFirst({ where: { id, asset: { deletedAt: null } }, include: { asset: { select: { name: true } } } });
    if (!inspection) throw new HttpError(404, "not found");
    return inspection;
  }

  app.get<{ Params: { id: string } }>("/api/assets/:id/inspections", async (req) => {
    const asset = await liveAsset(req.params.id);
    return prisma.inspection.findMany({ where: { assetId: asset.id }, orderBy: [{ inspectedAt: "desc" }, { createdAt: "desc" }], include: INCLUDE });
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/assets/:id/inspections", async (req, reply) => {
    const asset = await liveAsset(req.params.id);
    const { mediaIds, inspectedAt, ...data } = await parseInspection(req.body, asset.id);
    const inspection = await prisma.inspection.create({
      data: {
        ...data,
        assetId: asset.id,
        inspectedAt: inspectedAt ?? new Date(),
        createdBy: req.user?.username,
        media: { connect: mediaIds?.map((id) => ({ id })) },
      },
      include: INCLUDE,
    });
    await syncLastInspected(asset.id);
    await logAction(req, "inspection.create", "Inspection", inspection.id, { name: asset.name, condition: inspection.condition });
    return reply.code(201).send(inspection);
  });

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/inspections/:id", async (req) => {
    const existing = await find(req.params.id);
    const { mediaIds, ...data } = await parseInspection(req.body, existing.assetId);
    const inspection = await prisma.inspection.update({
      where: { id: existing.id },
      data: { ...data, ...(mediaIds ? { media: { set: mediaIds.map((id) => ({ id })) } } : {}) },
      include: INCLUDE,
    });
    await syncLastInspected(existing.assetId);
    await logAction(req, "inspection.update", "Inspection", existing.id, { name: existing.asset.name });
    return inspection;
  });

  app.delete<{ Params: { id: string } }>("/api/inspections/:id", async (req, reply) => {
    const existing = await find(req.params.id);
    await prisma.inspection.delete({ where: { id: existing.id } });
    await syncLastInspected(existing.assetId);
    await logAction(req, "inspection.delete", "Inspection", existing.id, { name: existing.asset.name, inspectedAt: existing.inspectedAt });
    return reply.code(204).send();
  });
}
