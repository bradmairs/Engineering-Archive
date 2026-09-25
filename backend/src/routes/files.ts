import { createReadStream } from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
import { OrganizeError, moveFile, undoMove } from "../services/fileOrganize.js";
import { extractOcrText } from "../services/ocr.js";
import { toCsv } from "../utils/csv.js";
import { mimeForExt } from "../utils/mime.js";
import { contentDisposition } from "../utils/contentDisposition.js";

const INLINE_SAFE_MIME = new Set(["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp", "text/plain"]);

interface ListQuery {
  assetId?: string;
  category?: string;
  q?: string;
  unassigned?: string;
  needsReview?: string;
  page?: string;
  pageSize?: string;
}

function buildFileWhere(query: ListQuery): Record<string, unknown> {
  const { assetId, category, q, unassigned, needsReview } = query;
  const where: Record<string, unknown> = {};
  if (assetId) where.assetId = assetId;
  if (unassigned === "true") where.assetId = null;
  if (category) where.category = category;
  if (needsReview === "true") where.needsReview = true;
  if (q) where.fileName = { contains: q };
  return where;
}

export default async function fileRoutes(app: FastifyInstance) {
  app.get<{ Querystring: ListQuery }>("/api/files", async (req) => {
    const where = buildFileWhere(req.query);
    const page = Math.max(1, Number(req.query.page ?? 1));
    const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize ?? 60)));

    const [items, total] = await Promise.all([
      prisma.fileDocument.findMany({
        where,
        orderBy: { modifiedAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { asset: true },
      }),
      prisma.fileDocument.count({ where }),
    ]);

    return { items, total, page, pageSize };
  });

  /** Exports the same filtered list as GET /api/files, in full (no pagination), as CSV. */
  app.get<{ Querystring: ListQuery }>("/api/files/export.csv", async (req, reply) => {
    const where = buildFileWhere(req.query);
    const items = await prisma.fileDocument.findMany({
      where,
      orderBy: { modifiedAt: "desc" },
      include: { asset: true },
    });

    const csv = toCsv(
      ["fileName", "category", "asset", "description", "revisionLabel", "fileSizeBytes", "modifiedAt"],
      items.map((item) => ({
        fileName: item.fileName,
        category: item.category ?? "",
        asset: item.asset?.name ?? "",
        description: item.description ?? "",
        revisionLabel: item.revisionLabel ?? "",
        fileSizeBytes: item.fileSize,
        modifiedAt: item.modifiedAt.toISOString(),
      })),
    );

    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("Content-Disposition", 'attachment; filename="files-export.csv"');
    return reply.send(csv);
  });

  app.patch<{
    Params: { id: string };
    Body: {
      assetId?: string | null;
      category?: string;
      description?: string;
      revisionLabel?: string | null;
      needsReview?: boolean;
    };
  }>("/api/files/:id", async (req, reply) => {
    const existing = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
    if (!existing) return reply.code(404).send({ error: "not found" });
    // Whitelist — the body must never be able to set relPath/checksum/etc.
    const { assetId, category, description, revisionLabel, needsReview } = req.body ?? {};
    const updated = await prisma.fileDocument.update({
      where: { id: req.params.id },
      data: { assetId, category, description, revisionLabel, needsReview },
    });
    if (assetId !== undefined && assetId !== existing.assetId) {
      await logAction(req, "file.reassign", "FileDocument", existing.id, {
        fileName: existing.fileName,
        fromAssetId: existing.assetId,
        toAssetId: assetId,
      });
    }
    return updated;
  });

  /** Existing folders and file types, for the File Review pickers and Files filter. */
  app.get("/api/files/facets", async () => {
    const rows = await prisma.fileDocument.findMany({ select: { relPath: true, category: true } });
    const folders = new Set<string>();
    for (const { relPath } of rows) {
      const parts = relPath.split("/").slice(0, -1);
      for (let i = 1; i <= parts.length; i++) folders.add(parts.slice(0, i).join("/"));
    }
    const categories = new Set(["drawing", "document", "spreadsheet", "other"]);
    for (const { category } of rows) if (category) categories.add(category);
    return {
      folders: [...folders].sort((a, b) => a.localeCompare(b)),
      categories: [...categories].sort((a, b) => a.localeCompare(b)),
    };
  });

  /**
   * File Review's single "apply" step: optionally renames the file and/or
   * moves it to another folder on the files volume, sets type/asset/
   * description, and (by default) marks it reviewed. `baseName` excludes the
   * extension, which is always kept.
   */
  app.post<{
    Params: { id: string };
    Body: {
      baseName?: string;
      folder?: string;
      category?: string;
      assetId?: string | null;
      description?: string | null;
      needsReview?: boolean;
    };
  }>("/api/files/:id/organize", async (req, reply) => {
    const item = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
    if (!item) return reply.code(404).send({ error: "not found" });
    const body = req.body ?? {};

    let category: string | undefined;
    if (body.category !== undefined) {
      category = body.category.trim().toLowerCase().slice(0, 40);
      if (!category) return reply.code(400).send({ error: "type cannot be empty" });
    }
    if (body.assetId) {
      const asset = await prisma.asset.findFirst({ where: { id: body.assetId, deletedAt: null }, select: { id: true } });
      if (!asset) return reply.code(400).send({ error: "asset not found" });
    }

    let moved;
    try {
      moved = await moveFile(item, { baseName: body.baseName, folder: body.folder });
    } catch (err) {
      if (err instanceof OrganizeError) return reply.code(400).send({ error: err.message });
      throw err;
    }

    let updated;
    try {
      updated = await prisma.fileDocument.update({
        where: { id: item.id },
        data: {
          ...(moved.changed ? { relPath: moved.relPath, fileName: moved.fileName } : {}),
          category,
          assetId: body.assetId,
          description: body.description === undefined ? undefined : body.description?.trim() || null,
          needsReview: body.needsReview ?? false,
        },
        include: { asset: true },
      });
    } catch (err) {
      if (moved.changed) await undoMove(item.relPath, moved.relPath);
      throw err;
    }

    if (moved.changed) {
      await logAction(req, "file.move", "FileDocument", item.id, { from: item.relPath, to: moved.relPath });
    }
    if (body.assetId !== undefined && body.assetId !== item.assetId) {
      await logAction(req, "file.reassign", "FileDocument", item.id, {
        fileName: updated.fileName,
        fromAssetId: item.assetId,
        toAssetId: body.assetId,
      });
    }
    if (category !== undefined && category !== item.category) {
      await logAction(req, "file.recategorize", "FileDocument", item.id, { from: item.category, to: category });
    }
    return updated;
  });

  /**
   * Returns every document in the same revision group as :id (the root
   * document plus every document pointing at it), oldest first. A document
   * with no revisions of its own and no revisionOfId is just itself.
   */
  app.get<{ Params: { id: string } }>("/api/files/:id/revisions", async (req, reply) => {
    const doc = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
    if (!doc) return reply.code(404).send({ error: "not found" });
    const rootId = doc.revisionOfId ?? doc.id;
    const group = await prisma.fileDocument.findMany({
      where: { OR: [{ id: rootId }, { revisionOfId: rootId }] },
      orderBy: { importedAt: "asc" },
    });
    return group;
  });

  /** Marks :id as a revision of `rootId` (resolved to its true root if `rootId` is itself a revision). */
  app.post<{ Params: { id: string }; Body: { rootId?: string } }>(
    "/api/files/:id/link-revision",
    async (req, reply) => {
      const doc = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
      if (!doc) return reply.code(404).send({ error: "not found" });
      if (!req.body.rootId) return reply.code(400).send({ error: "rootId required" });
      if (req.body.rootId === doc.id) return reply.code(400).send({ error: "a document can't be a revision of itself" });

      const target = await prisma.fileDocument.findUnique({ where: { id: req.body.rootId } });
      if (!target) return reply.code(404).send({ error: "target document not found" });
      const rootId = target.revisionOfId ?? target.id;

      // This doc may already be a root with revisions of its own — reparent
      // those onto the new root too, so the group stays flat.
      await prisma.fileDocument.updateMany({ where: { revisionOfId: doc.id }, data: { revisionOfId: rootId } });
      const updated = await prisma.fileDocument.update({
        where: { id: doc.id },
        data: { revisionOfId: rootId },
      });

      await logAction(req, "file.link-revision", "FileDocument", doc.id, {
        fileName: doc.fileName,
        rootId,
      });
      return updated;
    },
  );

  /** Removes :id from its revision group — it becomes its own standalone document again. */
  app.delete<{ Params: { id: string } }>("/api/files/:id/link-revision", async (req, reply) => {
    const doc = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
    if (!doc) return reply.code(404).send({ error: "not found" });
    const updated = await prisma.fileDocument.update({ where: { id: doc.id }, data: { revisionOfId: null } });
    await logAction(req, "file.unlink-revision", "FileDocument", doc.id, { fileName: doc.fileName });
    return updated;
  });

  /** Manually (re-)runs OCR for one document, regardless of OCR_ENABLED or prior state — useful right after enabling it or improving the source scan quality. */
  app.post<{ Params: { id: string } }>("/api/files/:id/ocr", async (req, reply) => {
    const doc = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
    if (!doc) return reply.code(404).send({ error: "not found" });
    if (!config.ocrEnabled) return reply.code(400).send({ error: "OCR is not enabled" });

    const ext = path.extname(doc.relPath).toLowerCase();
    const abs = path.join(config.filesRoot, doc.relPath);
    const text = await extractOcrText(abs, ext);
    const updated = await prisma.fileDocument.update({
      where: { id: doc.id },
      data: { ocrText: text, ocrRanAt: new Date() },
    });
    await logAction(req, "file.ocr", "FileDocument", doc.id, { fileName: doc.fileName, extracted: !!text });
    return updated;
  });

  // `?inline=1` shows PDFs/images/text in place (File Review preview); every
  // other type, and the default, downloads.
  app.get<{ Params: { id: string }; Querystring: { inline?: string } }>("/api/files/:id/download", async (req, reply) => {
    const item = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
    if (!item) return reply.code(404).send();
    const abs = path.join(config.filesRoot, item.relPath);
    const mime = mimeForExt(path.extname(item.relPath));
    const inline = req.query.inline === "1" && INLINE_SAFE_MIME.has(mime.toLowerCase());
    reply.header("Content-Type", mime);
    reply.header("Content-Disposition", contentDisposition(inline ? "inline" : "attachment", item.fileName));
    return reply.send(createReadStream(abs));
  });
}
