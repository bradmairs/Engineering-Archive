import path from "node:path";
import { prisma } from "../db.js";

export class InvalidDrawing extends Error {}

export interface DrawingData {
  title?: string;
  drawingNumber?: string | null;
  revision?: string | null;
  discipline?: string | null;
  status?: string | null;
  description?: string | null;
  address?: string | null;
  drawingDate?: Date | null;
  lat?: number | null;
  lon?: number | null;
  fileId?: string | null;
  assetTypeIds?: string[];
  assetIds?: string[];
}

const TEXT_FIELDS = ["drawingNumber", "revision", "discipline", "status", "description", "address"] as const;

function text(key: string, value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string") throw new InvalidDrawing(`${key} must be text`);
  return value.trim() || null;
}

function coordinate(key: string, value: unknown, limit: number): number | null {
  if (value === null || value === "") return null;
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n) || Math.abs(n) > limit) {
    throw new InvalidDrawing(`${key} must be a number between -${limit} and ${limit}`);
  }
  return n;
}

function idList(key: string, value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) {
    throw new InvalidDrawing(`${key} must be a list of ids`);
  }
  return [...new Set(value as string[])];
}

/** Validates a create/update body; `drawingId` is the drawing being edited, if any. */
export async function parseDrawing(body: Record<string, unknown>, opts: { creating: boolean; drawingId?: string }): Promise<DrawingData> {
  const data: DrawingData = {};

  if (body.title !== undefined || opts.creating) {
    const title = text("title", body.title ?? null);
    if (!title) throw new InvalidDrawing("title can't be empty");
    data.title = title;
  }
  for (const key of TEXT_FIELDS) {
    if (body[key] !== undefined) data[key] = text(key, body[key]);
  }
  if (data.discipline) data.discipline = data.discipline.toLowerCase();
  if (data.status) data.status = data.status.toLowerCase();

  if (body.drawingDate !== undefined) {
    if (body.drawingDate === null || body.drawingDate === "") {
      data.drawingDate = null;
    } else {
      const date = typeof body.drawingDate === "string" ? new Date(body.drawingDate) : null;
      if (!date || Number.isNaN(date.getTime())) throw new InvalidDrawing("drawingDate must be a date like 2026-03-31");
      data.drawingDate = date;
    }
  }
  if (body.lat !== undefined) data.lat = coordinate("lat", body.lat, 90);
  if (body.lon !== undefined) data.lon = coordinate("lon", body.lon, 180);

  if (body.assetTypeIds !== undefined) {
    const ids = idList("assetTypeIds", body.assetTypeIds);
    if ((await prisma.assetType.count({ where: { id: { in: ids } } })) !== ids.length) {
      throw new InvalidDrawing("assetTypeIds includes an asset type that doesn't exist");
    }
    data.assetTypeIds = ids;
  }
  if (body.assetIds !== undefined) {
    const ids = idList("assetIds", body.assetIds);
    if ((await prisma.asset.count({ where: { id: { in: ids }, deletedAt: null } })) !== ids.length) {
      throw new InvalidDrawing("assetIds includes an asset that doesn't exist");
    }
    data.assetIds = ids;
  }

  if (body.fileId !== undefined) {
    if (body.fileId === null) {
      data.fileId = null;
    } else {
      const file =
        typeof body.fileId === "string"
          ? await prisma.fileDocument.findFirst({ where: { id: body.fileId, deletedAt: null }, include: { drawing: { select: { id: true } } } })
          : null;
      if (!file) throw new InvalidDrawing("fileId doesn't match a file");
      if (file.drawing && file.drawing.id !== opts.drawingId) throw new InvalidDrawing("that file is already another drawing's file");
      data.fileId = file.id;
    }
  }
  return data;
}

export function toPrisma(data: DrawingData, mode: "create" | "update") {
  const { assetTypeIds, assetIds, fileId, ...scalars } = data;
  const link = (ids: string[]) =>
    mode === "create" ? { connect: ids.map((id) => ({ id })) } : { set: ids.map((id) => ({ id })) };
  return {
    ...scalars,
    ...(fileId !== undefined ? { file: fileId ? { connect: { id: fileId } } : { disconnect: true } } : {}),
    ...(assetTypeIds ? { assetTypes: link(assetTypeIds) } : {}),
    ...(assetIds ? { assets: link(assetIds) } : {}),
  };
}

/** A drawing title from a file name: "WS-104_site-plan_rev-B.pdf" → "WS-104 site plan rev B". */
export function titleFromFileName(fileName: string): string {
  return path.basename(fileName, path.extname(fileName)).replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim() || fileName;
}
