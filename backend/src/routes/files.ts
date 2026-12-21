import path from "node:path";
import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { AiUnavailable, suggestDrawingDetails, summarizeDocument } from "../services/aiDocuments.js";
import { logAction } from "../services/audit.js";
import { type OrganizeInput, OrganizeError, applyOrganize } from "../services/fileOrganize.js";
import { suggestDocumentName } from "../services/fileNameSuggest.js";
import { extractOcrText } from "../services/ocr.js";
import { toCsv } from "../utils/csv.js";
import { deleteFromVolume } from "../services/trash.js";
import { mimeForExt } from "../utils/mime.js";
import { contentDisposition } from "../utils/contentDisposition.js";
import { parsePaging } from "../utils/paging.js";
import { sendDiskFile } from "../utils/sendFile.js";
import { checkAssetId } from "../utils/validate.js";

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
    const { page, pageSize, skip, take } = parsePaging(req.query, 60);

    const [items, total] = await Promise.all([
      prisma.fileDocument.findMany({
        where,
        orderBy: [{ modifiedAt: "desc" }, { id: "asc" }],
        skip,
        take,
        include: { asset: true },
      }),
      prisma.fileDocument.count({ where }),
    ]);

    // The list only shows the start of the recognised text; the whole of it can be megabytes per page.
    return { items: items.map((f) => ({ ...f, ocrText: f.ocrText?.slice(0, 200) ?? null })), total, page, pageSize };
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
      category?: string | null;
      description?: string | null;
      revisionLabel?: string | null;
      needsReview?: boolean;
    };
  }>("/api/files/:id", async (req, reply) => {
    const existing = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
    if (!existing) return reply.code(404).send({ error: "not found" });
    // Whitelist — the body must never be able to set relPath/checksum/etc.
    const assetId = await checkAssetId(req.body.assetId);
    const { revisionLabel, needsReview } = req.body;
    const tidy = (v: string | null | undefined) => (typeof v === "string" ? v.trim() || null : v);
    const category = tidy(req.body?.category);
    const description = tidy(req.body?.description);
    const updated = await prisma.fileDocument.update({
      where: { id: req.params.id },
      data: { assetId, category, description, revisionLabel, needsReview },
    });
    if (category !== undefined && category !== existing.category) {
      await logAction(req, "file.recategorize", "FileDocument", existing.id, { from: existing.category, to: category });
    }
    if (description !== undefined && description !== existing.description) {
      await logAction(req, "file.describe", "FileDocument", existing.id, { fileName: existing.fileName });
    }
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
  async function auditOrganize(
    req: import("fastify").FastifyRequest,
    before: { id: string; relPath: string; assetId: string | null; category: string | null },
    result: Awaited<ReturnType<typeof applyOrganize>>,
    assetId: string | null | undefined,
  ) {
    const { updated, moved, category } = result;
    if (moved.changed) await logAction(req, "file.move", "FileDocument", before.id, { from: before.relPath, to: moved.relPath });
    if (assetId !== undefined && assetId !== before.assetId) {
      await logAction(req, "file.reassign", "FileDocument", before.id, {
        fileName: updated.fileName,
        fromAssetId: before.assetId,
        toAssetId: assetId,
      });
    }
    if (category !== undefined && category !== before.category) {
      await logAction(req, "file.recategorize", "FileDocument", before.id, { from: before.category, to: category });
    }
  }

  app.post<{ Params: { id: string }; Body: OrganizeInput }>("/api/files/:id/organize", async (req, reply) => {
    const item = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
    if (!item) return reply.code(404).send({ error: "not found" });
    const body = req.body ?? {};
    try {
      const result = await applyOrganize(item, body);
      await auditOrganize(req, item, result, body.assetId);
      return result.updated;
    } catch (err) {
      if (err instanceof OrganizeError) return reply.code(400).send({ error: err.message });
      throw err;
    }
  });

  /**
   * Applies the same folder/type/asset to many files at once (no renaming —
   * names are per-file). Each file succeeds or fails on its own; the response
   * lists the outcome for every id.
   */
  app.post<{ Body: { ids?: string[]; folder?: string; category?: string; assetId?: string | null } }>(
    "/api/files/bulk-organize",
    async (req, reply) => {
      const { ids, folder, category, assetId } = req.body ?? {};
      if (!Array.isArray(ids) || !ids.length) return reply.code(400).send({ error: "ids is required" });
      if (ids.length > 500) return reply.code(400).send({ error: "at most 500 files at a time" });
      if (folder === undefined && category === undefined && assetId === undefined) {
        return reply.code(400).send({ error: "choose a folder, type or asset to apply" });
      }

      const results: { id: string; ok: boolean; relPath?: string; error?: string }[] = [];
      for (const id of ids) {
        const item = await prisma.fileDocument.findUnique({ where: { id } });
        if (!item) {
          results.push({ id, ok: false, error: "not found" });
          continue;
        }
        try {
          const result = await applyOrganize(item, { folder, category, assetId });
          await auditOrganize(req, item, result, assetId);
          results.push({ id, ok: true, relPath: result.updated.relPath });
        } catch (err) {
          results.push({ id, ok: false, error: err instanceof OrganizeError ? err.message : "unexpected error" });
        }
      }
      return { results };
    },
  );

  /** AI-suggested title (base name only) for a document, from its text or first page. Not stored. */
  app.post<{ Params: { id: string } }>("/api/files/:id/suggest-name", async (req, reply) => {
    const item = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
    if (!item) return reply.code(404).send({ error: "not found" });
    const result = await suggestDocumentName(item.relPath);
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return { suggestedName: result.name };
  });

  /** Ollama reads the file's title block and suggests drawing register details (nothing is saved). */
  app.post<{ Params: { id: string } }>("/api/files/:id/ai/drawing-details", async (req, reply) => {
    const item = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
    if (!item) return reply.code(404).send({ error: "not found" });
    try {
      return { suggestion: await suggestDrawingDetails(item.relPath, item.fileName) };
    } catch (err) {
      if (err instanceof AiUnavailable) return reply.code(502).send({ error: err.message });
      throw err;
    }
  });

  /** Ollama's short summary of the file (nothing is saved; the UI offers it as the description). */
  app.post<{ Params: { id: string } }>("/api/files/:id/ai/summary", async (req, reply) => {
    const item = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
    if (!item) return reply.code(404).send({ error: "not found" });
    try {
      return { summary: await summarizeDocument(item.relPath, item.fileName) };
    } catch (err) {
      if (err instanceof AiUnavailable) return reply.code(502).send({ error: err.message });
      throw err;
    }
  });

  /**
   * Permanently deletes the file from the files volume and the archive.
   * Files have no trash, so this is immediate; the UI asks first.
   */
  app.delete<{ Params: { id: string } }>("/api/files/:id", async (req, reply) => {
    const item = await prisma.fileDocument.findUnique({ where: { id: req.params.id } });
    if (!item) return reply.code(404).send({ error: "not found" });
    await deleteFromVolume(config.filesRoot, item.relPath);
    await prisma.fileDocument.updateMany({ where: { revisionOfId: item.id }, data: { revisionOfId: null } });
    await prisma.fileDocument.delete({ where: { id: item.id } });
    await logAction(req, "file.delete", "FileDocument", item.id, { relPath: item.relPath });
    return reply.code(204).send();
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
      if (rootId === doc.id) {
        // Making the group's root a revision of one of its own revisions: that one becomes the root instead.
        const [, , updated] = await prisma.$transaction([
          prisma.fileDocument.update({ where: { id: target.id }, data: { revisionOfId: null } }),
          prisma.fileDocument.updateMany({ where: { revisionOfId: doc.id, id: { not: target.id } }, data: { revisionOfId: target.id } }),
          prisma.fileDocument.update({ where: { id: doc.id }, data: { revisionOfId: target.id } }),
        ]);
        await logAction(req, "file.link-revision", "FileDocument", doc.id, { fileName: doc.fileName, rootId: target.id });
        return updated;
      }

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
    return sendDiskFile(req, reply, abs, {
      contentType: mime,
      disposition: contentDisposition(inline ? "inline" : "attachment", item.fileName),
    });
  });
}
