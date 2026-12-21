import type { FastifyInstance } from "fastify";
import fs from "node:fs/promises";
import path from "node:path";
import { prisma } from "../db.js";
import { aiEnabled } from "../services/aiDocuments.js";
import { logAction } from "../services/audit.js";
import { type DrawingData, InvalidDrawing, parseDrawing, titleFromFileName, toPrisma } from "../services/drawingInput.js";
import { DRAWING_INCLUDE } from "../services/drawingQuery.js";
import { queueSetProcessing, queueSetRenameWithAi, syncSetFiles } from "../services/drawingSets.js";
import { fileDocumentData } from "../services/fileIngest.js";
import { hideTrashedSetFiles } from "../services/liveFile.js";
import { OrganizeError } from "../services/fileOrganize.js";
import { receiveFileUpload, UploadError } from "../services/fileUpload.js";

const SET_DETAIL = {
  file: { select: { id: true, fileName: true, relPath: true, fileSize: true, deletedAt: true } },
  drawings: { include: DRAWING_INCLUDE, orderBy: { sheetNumber: "asc" as const } },
};

export default async function drawingSetRoutes(app: FastifyInstance) {
  app.get("/api/drawing-sets", async () =>
    prisma.drawingSet.findMany({
      orderBy: { createdAt: "desc" },
      include: { _count: { select: { drawings: true } } },
    }),
  );

  app.get<{ Params: { id: string } }>("/api/drawing-sets/:id", async (req, reply) => {
    const set = await prisma.drawingSet.findUnique({ where: { id: req.params.id }, include: SET_DETAIL });
    if (!set) return reply.code(404).send({ error: "not found" });
    return hideTrashedSetFiles(set);
  });

  /**
   * Uploads one drawing-set PDF and starts processing it in the background
   * (split into sheets, each named — by AI when enabled). Multipart: an
   * optional JSON `data` part with assetTypeIds/assetIds for every sheet,
   * before the `file` part. Answers 202 with the set; poll it for progress.
   */
  app.post("/api/drawing-sets/upload", async (req, reply) => {
    let upload;
    try {
      upload = await receiveFileUpload(req, "Drawings");
    } catch (err) {
      if (err instanceof UploadError) return reply.code(err.statusCode).send({ error: err.message });
      throw err;
    }
    const { fields, saved } = upload;
    const discard = (code: number, error: string) => fs.rm(saved.absPath, { force: true }).then(() => reply.code(code).send({ error }));

    if (path.extname(saved.relPath).toLowerCase() !== ".pdf") return discard(400, "A drawing set must be a PDF");
    let links: DrawingData;
    try {
      const body = fields.data ? JSON.parse(fields.data) : {};
      links = await parseDrawing({ assetTypeIds: body.assetTypeIds ?? [], assetIds: body.assetIds ?? [] }, { creating: false });
    } catch (err) {
      return discard(400, err instanceof InvalidDrawing ? err.message : "data must be JSON");
    }

    const fileData = await fileDocumentData(saved.absPath, saved.relPath, await fs.stat(saved.absPath));
    const file = await prisma.fileDocument.create({
      data: { relPath: saved.relPath, ...fileData, category: "drawing set", needsReview: false },
    });
    const set = await prisma.drawingSet.create({
      data: { name: titleFromFileName(file.fileName), file: { connect: { id: file.id } } },
      include: SET_DETAIL,
    });
    await logAction(req, "drawing-set.upload", "DrawingSet", set.id, { relPath: file.relPath, ai: aiEnabled() });
    void queueSetProcessing(set.id, { assetTypeIds: links.assetTypeIds ?? [], assetIds: links.assetIds ?? [] });
    return reply.code(202).send(set);
  });

  /**
   * Saves the review: the set's name/description, any sheets' fields (each
   * validated like a single drawing), and optionally asset types/assets for
   * every sheet. `renameFiles` (default true) moves the files to match.
   */
  app.patch<{
    Params: { id: string };
    Body: {
      name?: unknown;
      description?: unknown;
      renameFiles?: unknown;
      assetTypeIds?: unknown;
      assetIds?: unknown;
      drawings?: unknown;
    };
  }>("/api/drawing-sets/:id", async (req, reply) => {
    const set = await prisma.drawingSet.findUnique({ where: { id: req.params.id }, include: { drawings: { select: { id: true } } } });
    if (!set) return reply.code(404).send({ error: "not found" });
    if (set.status === "processing") return reply.code(409).send({ error: "The set is still being processed — wait for it to finish" });
    const body = req.body ?? {};

    const setData: { name?: string; description?: string | null } = {};
    if (body.name !== undefined) {
      if (typeof body.name !== "string" || !body.name.trim()) return reply.code(400).send({ error: "name can't be empty" });
      setData.name = body.name.trim().slice(0, 200);
    }
    if (body.description !== undefined) {
      if (body.description !== null && typeof body.description !== "string") return reply.code(400).send({ error: "description must be text" });
      setData.description = (body.description as string | null)?.trim() || null;
    }

    const ownIds = new Set(set.drawings.map((d) => d.id));
    const sheetUpdates: { id: string; data: DrawingData }[] = [];
    let links: DrawingData = {};
    try {
      if (body.drawings !== undefined) {
        if (!Array.isArray(body.drawings)) throw new InvalidDrawing("drawings must be a list");
        for (const raw of body.drawings as Record<string, unknown>[]) {
          if (!raw || typeof raw.id !== "string" || !ownIds.has(raw.id)) throw new InvalidDrawing("drawings includes one that isn't in this set");
          const { id, ...fields } = raw;
          // Only register fields here; files and links are handled set-wide.
          const { fileId: _f, assetTypeIds: _t, assetIds: _a, ...allowed } = fields;
          sheetUpdates.push({ id, data: await parseDrawing(allowed, { creating: false, drawingId: id }) });
        }
      }
      links = await parseDrawing(
        { ...(body.assetTypeIds !== undefined ? { assetTypeIds: body.assetTypeIds } : {}), ...(body.assetIds !== undefined ? { assetIds: body.assetIds } : {}) },
        { creating: false },
      );
    } catch (err) {
      if (err instanceof InvalidDrawing) return reply.code(400).send({ error: err.message });
      throw err;
    }

    await prisma.$transaction([
      prisma.drawingSet.update({ where: { id: set.id }, data: setData }),
      ...sheetUpdates.map((u) => prisma.drawing.update({ where: { id: u.id }, data: toPrisma(u.data, "update") })),
      ...(links.assetTypeIds || links.assetIds
        ? set.drawings.map((d) => prisma.drawing.update({ where: { id: d.id }, data: toPrisma(links, "update") }))
        : []),
    ]);

    if (body.renameFiles !== false) {
      try {
        await syncSetFiles(set.id);
      } catch (err) {
        if (err instanceof OrganizeError) return reply.code(400).send({ error: `Saved, but renaming files failed: ${err.message}` });
        throw err;
      }
    }
    await logAction(req, "drawing-set.update", "DrawingSet", set.id, {
      name: setData.name,
      sheetsEdited: sheetUpdates.length,
      linksChanged: !!(links.assetTypeIds || links.assetIds),
    });
    return hideTrashedSetFiles(await prisma.drawingSet.findUnique({ where: { id: set.id }, include: SET_DETAIL }));
  });

  /** Re-reads every sheet with AI and overwrites the names it finds, then renames the set. Runs in the background. */
  app.post<{ Params: { id: string } }>("/api/drawing-sets/:id/rename-with-ai", async (req, reply) => {
    if (!aiEnabled()) return reply.code(400).send({ error: "AI analysis is turned off on this server" });
    const set = await prisma.drawingSet.findUnique({ where: { id: req.params.id } });
    if (!set) return reply.code(404).send({ error: "not found" });
    if (set.status === "processing") return reply.code(409).send({ error: "The set is already being processed" });
    const updated = await prisma.drawingSet.update({ where: { id: set.id }, data: { status: "processing", error: null }, include: SET_DETAIL });
    await logAction(req, "drawing-set.rename-with-ai", "DrawingSet", set.id, { name: set.name });
    void queueSetRenameWithAi(set.id);
    return reply.code(202).send(hideTrashedSetFiles(updated));
  });

  /** Removes the set and its sheets from the drawing register. Their files (and the original PDF) stay in Files. */
  app.delete<{ Params: { id: string } }>("/api/drawing-sets/:id", async (req, reply) => {
    const set = await prisma.drawingSet.findUnique({ where: { id: req.params.id } });
    if (!set) return reply.code(404).send({ error: "not found" });
    if (set.status === "processing") return reply.code(409).send({ error: "Wait for processing to finish before deleting the set" });
    const { count } = await prisma.drawing.deleteMany({ where: { setId: set.id } });
    await prisma.drawingSet.delete({ where: { id: set.id } });
    await logAction(req, "drawing-set.delete", "DrawingSet", set.id, { name: set.name, sheets: count });
    return reply.code(204).send();
  });
}
