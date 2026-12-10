import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { MultipartFile } from "@fastify/multipart";
import type { FastifyInstance } from "fastify";
import { config, PHOTO_EXTENSIONS, VIDEO_EXTENSIONS } from "../config.js";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
import { fileDocumentData } from "../services/fileIngest.js";
import { receiveFileUpload, UploadError } from "../services/fileUpload.js";
import { ingestMediaFile } from "../services/mediaIngest.js";

function sanitizeSegment(input: string): string {
  return input.replace(/[/\\:*?"<>|]/g, "_").trim().slice(0, 100) || "upload";
}

/**
 * Direct capture-from-phone upload for the WebUI (Upload page) — distinct
 * from routes/ingest.ts, which is for external systems authenticating with
 * an API key. This one runs behind the normal session login and files
 * uploads under MEDIA_ROOT/Mobile Uploads/<date>/ so the usual scanner
 * folder-name matching still applies when no asset is chosen up front.
 */
export default async function uploadRoutes(app: FastifyInstance) {
  app.post("/api/upload", async (req, reply) => {
    const fields: Record<string, string> = {};
    let filePart: MultipartFile | null = null;

    for await (const part of req.parts()) {
      if (part.type === "file") {
        if (filePart) {
          await part.toBuffer().catch(() => undefined);
          continue;
        }
        filePart = part;
      } else {
        fields[part.fieldname] = String(part.value);
      }
    }

    if (!filePart) {
      return reply.code(400).send({ error: "No file uploaded (expected a 'file' part)" });
    }

    const { assetId, latitude, longitude } = fields;
    let explicitAssetId: string | undefined;
    if (assetId) {
      const asset = await prisma.asset.findUnique({ where: { id: assetId } });
      if (!asset) {
        await filePart.toBuffer().catch(() => undefined);
        return reply.code(400).send({ error: `assetId '${assetId}' does not exist` });
      }
      explicitAssetId = assetId;
    }

    const ext = path.extname(filePart.filename || "").toLowerCase() || ".jpg";
    const kind = PHOTO_EXTENSIONS.has(ext) ? "PHOTO" : VIDEO_EXTENSIONS.has(ext) ? "VIDEO" : null;
    if (!kind) {
      await filePart.toBuffer().catch(() => undefined);
      return reply.code(400).send({ error: `Unsupported file type '${ext}'` });
    }

    const today = new Date().toISOString().slice(0, 10);
    const fileName = `${Date.now()}-${sanitizeSegment(filePart.filename || `upload${ext}`)}`;
    const relPath = ["Mobile Uploads", today, fileName].join("/");
    const absPath = path.join(config.mediaRoot, relPath);

    await fs.mkdir(path.dirname(absPath), { recursive: true });
    await pipeline(filePart.file, createWriteStream(absPath));
    const stat = await fs.stat(absPath);

    const item = await ingestMediaFile({
      absPath,
      relPath,
      kind,
      fileSize: stat.size,
      modifiedAt: stat.mtime,
      overrideGpsLat: latitude ? Number(latitude) : undefined,
      overrideGpsLon: longitude ? Number(longitude) : undefined,
      explicitAssetId,
      markReviewed: explicitAssetId !== undefined,
    });

    await logAction(req, "media.upload", "MediaItem", item.id, { fileName: item.fileName, viaAssetId: explicitAssetId });

    return reply.code(201).send(item);
  });

  /**
   * Uploads one general file (drawing, PDF, spreadsheet…) into FILES_ROOT —
   * the Files counterpart of /api/upload. Text fields must come before the
   * file part. Lands in `folder` (default "Uploads/<date>"), never
   * overwriting (a clash gets "-2"…), and is indexed exactly as a scan would.
   */
  app.post("/api/files/upload", async (req, reply) => {
    let upload;
    try {
      upload = await receiveFileUpload(req, `Uploads/${new Date().toISOString().slice(0, 10)}`);
    } catch (err) {
      if (err instanceof UploadError) return reply.code(err.statusCode).send({ error: err.message });
      throw err;
    }
    const { fields, saved } = upload;

    const { assetId, category, description } = fields;
    if (assetId && !(await prisma.asset.findFirst({ where: { id: assetId, deletedAt: null } }))) {
      await fs.rm(saved.absPath, { force: true });
      return reply.code(400).send({ error: `assetId '${assetId}' does not exist` });
    }

    const data = await fileDocumentData(saved.absPath, saved.relPath, await fs.stat(saved.absPath));
    const doc = await prisma.fileDocument.create({
      data: {
        relPath: saved.relPath,
        ...data,
        assetId: assetId || data.assetId,
        category: category?.trim() || data.category,
        description: description?.trim() || null,
        // Choosing the asset up front is the review; otherwise it waits in File Review like a scanned file.
        needsReview: !assetId,
      },
    });
    await logAction(req, "file.upload", "FileDocument", doc.id, { relPath: doc.relPath, assetId: doc.assetId });
    return reply.code(201).send(doc);
  });
}
