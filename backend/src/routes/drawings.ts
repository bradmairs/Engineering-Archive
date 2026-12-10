import type { FastifyInstance } from "fastify";
import fs from "node:fs/promises";
import path from "node:path";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
import { fileDocumentData } from "../services/fileIngest.js";
import { receiveFileUpload, UploadError } from "../services/fileUpload.js";

export const DEFAULT_DISCIPLINES = ["civil", "mechanical", "electrical", "structural", "process", "instrumentation", "architectural"];
export const DEFAULT_STATUSES = ["draft", "for approval", "issued for construction", "as built", "superseded"];

const DRAWING_INCLUDE = {
  assetTypes: { select: { id: true, label: true, color: true }, orderBy: { label: "asc" } },
  assets: { where: { deletedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" } },
  file: { select: { id: true, fileName: true, relPath: true, fileSize: true } },
} as const;

class InvalidDrawing extends Error {}

interface DrawingData {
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
async function parseDrawing(body: Record<string, unknown>, opts: { creating: boolean; drawingId?: string }): Promise<DrawingData> {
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
          ? await prisma.fileDocument.findUnique({ where: { id: body.fileId }, include: { drawing: { select: { id: true } } } })
          : null;
      if (!file) throw new InvalidDrawing("fileId doesn't match a file");
      if (file.drawing && file.drawing.id !== opts.drawingId) throw new InvalidDrawing("that file is already another drawing's file");
      data.fileId = file.id;
    }
  }
  return data;
}

function toPrisma(data: DrawingData, mode: "create" | "update") {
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
function titleFromFileName(fileName: string): string {
  return path.basename(fileName, path.extname(fileName)).replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim() || fileName;
}

export default async function drawingRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { q?: string; assetTypeId?: string; assetId?: string; discipline?: string; status?: string } }>(
    "/api/drawings",
    async (req) => {
      const { q, assetTypeId, assetId, discipline, status } = req.query;
      const term = q?.trim();
      return prisma.drawing.findMany({
        where: {
          ...(assetTypeId ? { assetTypes: { some: { id: assetTypeId } } } : {}),
          ...(assetId ? { assets: { some: { id: assetId } } } : {}),
          ...(discipline ? { discipline } : {}),
          ...(status ? { status } : {}),
          ...(term
            ? {
                OR: [
                  { title: { contains: term } },
                  { drawingNumber: { contains: term } },
                  { revision: { contains: term } },
                  { description: { contains: term } },
                  { address: { contains: term } },
                  { file: { fileName: { contains: term } } },
                ],
              }
            : {}),
        },
        include: DRAWING_INCLUDE,
        orderBy: [{ drawingNumber: "asc" }, { revision: "asc" }, { title: "asc" }],
      });
    },
  );

  /** Discipline/status choices (defaults plus anything in use) and how many drawing-typed files aren't drawings yet. */
  app.get("/api/drawings/facets", async () => {
    const [rows, unlinkedFiles] = await Promise.all([
      prisma.drawing.findMany({ select: { discipline: true, status: true } }),
      prisma.fileDocument.count({ where: { category: "drawing", drawing: null } }),
    ]);
    const collect = (defaults: string[], used: (string | null)[]) =>
      [...new Set([...defaults, ...used.filter((v): v is string => !!v)])].sort((a, b) => a.localeCompare(b));
    return {
      disciplines: collect(DEFAULT_DISCIPLINES, rows.map((r) => r.discipline)),
      statuses: collect(DEFAULT_STATUSES, rows.map((r) => r.status)),
      unlinkedFiles,
    };
  });

  /** Files on the files volume that could become a drawing's file (not already one), drawing-typed first. */
  app.get<{ Querystring: { q?: string } }>("/api/drawings/available-files", async (req) => {
    const term = req.query.q?.trim();
    return prisma.fileDocument.findMany({
      where: { drawing: null, ...(term ? { OR: [{ fileName: { contains: term } }, { relPath: { contains: term } }] } : {}) },
      select: { id: true, fileName: true, relPath: true, category: true },
      orderBy: [{ category: "asc" }, { relPath: "asc" }],
      take: 200,
    });
  });

  app.get<{ Params: { id: string } }>("/api/drawings/:id", async (req, reply) => {
    const drawing = await prisma.drawing.findUnique({ where: { id: req.params.id }, include: DRAWING_INCLUDE });
    if (!drawing) return reply.code(404).send({ error: "not found" });
    const revisions = drawing.drawingNumber
      ? await prisma.drawing.findMany({
          where: { drawingNumber: drawing.drawingNumber, id: { not: drawing.id } },
          select: { id: true, title: true, revision: true, status: true, drawingDate: true },
          orderBy: { revision: "asc" },
        })
      : [];
    return { ...drawing, revisions };
  });

  app.post<{ Body: Record<string, unknown> }>("/api/drawings", async (req, reply) => {
    let data: DrawingData;
    try {
      data = await parseDrawing(req.body ?? {}, { creating: true });
    } catch (err) {
      if (err instanceof InvalidDrawing) return reply.code(400).send({ error: err.message });
      throw err;
    }
    const drawing = await prisma.drawing.create({
      data: toPrisma(data, "create") as Parameters<typeof prisma.drawing.create>[0]["data"],
      include: DRAWING_INCLUDE,
    });
    await logAction(req, "drawing.create", "Drawing", drawing.id, { title: drawing.title, drawingNumber: drawing.drawingNumber });
    return reply.code(201).send(drawing);
  });

  /**
   * Uploads a drawing's file onto the files volume (default folder "Drawings")
   * and creates the drawing in one step. Multipart: the drawing's fields as a
   * JSON `data` part plus an optional `folder`, both before the `file` part.
   */
  app.post("/api/drawings/upload", async (req, reply) => {
    let upload;
    try {
      upload = await receiveFileUpload(req, "Drawings");
    } catch (err) {
      if (err instanceof UploadError) return reply.code(err.statusCode).send({ error: err.message });
      throw err;
    }
    const { fields, saved } = upload;

    let data: DrawingData;
    try {
      let body: Record<string, unknown> = {};
      try {
        body = fields.data ? JSON.parse(fields.data) : {};
      } catch {
        throw new InvalidDrawing("data must be JSON");
      }
      const fileName = path.basename(saved.relPath);
      data = await parseDrawing({ title: titleFromFileName(fileName), ...body, fileId: undefined }, { creating: true });
    } catch (err) {
      await fs.rm(saved.absPath, { force: true });
      if (err instanceof InvalidDrawing) return reply.code(400).send({ error: err.message });
      throw err;
    }

    const fileData = await fileDocumentData(saved.absPath, saved.relPath, await fs.stat(saved.absPath));
    const file = await prisma.fileDocument.create({
      data: {
        relPath: saved.relPath,
        ...fileData,
        category: "drawing",
        assetId: data.assetIds?.length === 1 ? data.assetIds[0] : fileData.assetId,
        description: data.title,
        needsReview: false,
      },
    });
    const drawing = await prisma.drawing.create({
      data: toPrisma({ ...data, fileId: file.id }, "create") as Parameters<typeof prisma.drawing.create>[0]["data"],
      include: DRAWING_INCLUDE,
    });
    await logAction(req, "drawing.upload", "Drawing", drawing.id, { title: drawing.title, relPath: file.relPath });
    return reply.code(201).send(drawing);
  });

  /** Makes a drawing for every drawing-typed file that isn't one yet, carrying over its asset. */
  app.post("/api/drawings/import-files", async (req) => {
    const files = await prisma.fileDocument.findMany({
      where: { category: "drawing", drawing: null },
      select: { id: true, fileName: true, description: true, revisionLabel: true, assetId: true },
    });
    for (const f of files) {
      await prisma.drawing.create({
        data: {
          title: f.description?.trim() || titleFromFileName(f.fileName),
          revision: f.revisionLabel,
          file: { connect: { id: f.id } },
          ...(f.assetId ? { assets: { connect: { id: f.assetId } } } : {}),
        },
      });
    }
    await logAction(req, "drawing.import-files", "Drawing", null, { count: files.length });
    return { created: files.length };
  });

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/drawings/:id", async (req, reply) => {
    const existing = await prisma.drawing.findUnique({ where: { id: req.params.id } });
    if (!existing) return reply.code(404).send({ error: "not found" });
    let data: DrawingData;
    try {
      data = await parseDrawing(req.body ?? {}, { creating: false, drawingId: existing.id });
    } catch (err) {
      if (err instanceof InvalidDrawing) return reply.code(400).send({ error: err.message });
      throw err;
    }
    const drawing = await prisma.drawing.update({
      where: { id: existing.id },
      data: toPrisma(data, "update"),
      include: DRAWING_INCLUDE,
    });
    await logAction(req, "drawing.update", "Drawing", drawing.id, { title: drawing.title, fields: Object.keys(data) });
    return drawing;
  });

  /** Removes the drawing record only — its file stays on the files volume and in Files. */
  app.delete<{ Params: { id: string } }>("/api/drawings/:id", async (req, reply) => {
    const existing = await prisma.drawing.findUnique({ where: { id: req.params.id } });
    if (!existing) return reply.code(404).send({ error: "not found" });
    await prisma.drawing.delete({ where: { id: existing.id } });
    await logAction(req, "drawing.delete", "Drawing", existing.id, { title: existing.title, drawingNumber: existing.drawingNumber });
    return reply.code(204).send();
  });
}
