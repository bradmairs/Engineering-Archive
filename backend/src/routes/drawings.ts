import type { FastifyInstance } from "fastify";
import fs from "node:fs/promises";
import path from "node:path";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
import { fileDocumentData } from "../services/fileIngest.js";
import { DRAWING_INCLUDE, type DrawingFilters, findDrawings } from "../services/drawingQuery.js";
import { type DrawingData, InvalidDrawing, parseDrawing, titleFromFileName, toPrisma } from "../services/drawingInput.js";
import { pdfPageCount, queueSetProcessing } from "../services/drawingSets.js";
import { hideTrashedFile } from "../services/liveFile.js";
import { receiveFileUpload, UploadError } from "../services/fileUpload.js";

export const DEFAULT_DISCIPLINES = ["civil", "mechanical", "electrical", "structural", "process", "instrumentation", "architectural"];
export const DEFAULT_STATUSES = ["draft", "for approval", "issued for construction", "as built", "superseded"];


export default async function drawingRoutes(app: FastifyInstance) {
  app.get<{ Querystring: DrawingFilters }>("/api/drawings", async (req) => findDrawings(req.query));

  /** Discipline/status choices (defaults plus anything in use) and how many drawing-typed files aren't drawings yet. */
  app.get("/api/drawings/facets", async () => {
    const [rows, unlinkedFiles] = await Promise.all([
      prisma.drawing.findMany({ select: { discipline: true, status: true } }),
      prisma.fileDocument.count({ where: { category: "drawing", drawing: null, deletedAt: null } }),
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
      where: { drawing: null, deletedAt: null, ...(term ? { OR: [{ fileName: { contains: term } }, { relPath: { contains: term } }] } : {}) },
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
    return { ...hideTrashedFile(drawing), revisions };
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
    let typedBody: Record<string, unknown> = {};
    try {
      let body: Record<string, unknown> = {};
      try {
        body = fields.data ? JSON.parse(fields.data) : {};
      } catch {
        throw new InvalidDrawing("data must be JSON");
      }
      typedBody = body;
      const fileName = path.basename(saved.relPath);
      data = await parseDrawing({ title: titleFromFileName(fileName), ...body, fileId: undefined }, { creating: true });
    } catch (err) {
      await fs.rm(saved.absPath, { force: true });
      if (err instanceof InvalidDrawing) return reply.code(400).send({ error: err.message });
      throw err;
    }

    const fileData = await fileDocumentData(saved.absPath, saved.relPath, await fs.stat(saved.absPath));

    // A PDF with several sheets is a drawing set: split it into one drawing per sheet, the same as a set upload.
    if (path.extname(saved.relPath).toLowerCase() === ".pdf" && (await pdfPageCount(saved.absPath)) > 1) {
      const typedTitle = typeof typedBody.title === "string" ? typedBody.title.trim() : "";
      const setFile = await prisma.fileDocument.create({
        data: { relPath: saved.relPath, ...fileData, category: "drawing set", needsReview: false },
      });
      const set = await prisma.drawingSet.create({
        data: { name: typedTitle || titleFromFileName(setFile.fileName), file: { connect: { id: setFile.id } } },
      });
      await logAction(req, "drawing-set.upload", "DrawingSet", set.id, { relPath: setFile.relPath, via: "drawing upload" });
      void queueSetProcessing(set.id, { assetTypeIds: data.assetTypeIds ?? [], assetIds: data.assetIds ?? [] });
      return reply.code(202).send({ ...set, kind: "set" });
    }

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
      where: { category: "drawing", drawing: null, deletedAt: null },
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
    return hideTrashedFile(drawing);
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
