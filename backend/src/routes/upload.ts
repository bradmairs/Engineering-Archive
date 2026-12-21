import fs from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
import { fileDocumentData } from "../services/fileIngest.js";
import { receiveFileUpload, UploadError } from "../services/fileUpload.js";
import { ingestMediaFile } from "../services/mediaIngest.js";
import { placeUpload, receiveMediaUpload, sanitizeSegment } from "../services/mediaUpload.js";
import { HttpError } from "../utils/httpError.js";
import { checkAssetId, parseCoordinate } from "../utils/validate.js";

/**
 * Direct capture-from-phone upload for the WebUI (Upload page) — distinct
 * from routes/ingest.ts, which is for external systems authenticating with
 * an API key. This one runs behind the normal session login and files
 * uploads under MEDIA_ROOT/Mobile Uploads/<date>/ so the usual scanner
 * folder-name matching still applies when no asset is chosen up front.
 */
export default async function uploadRoutes(app: FastifyInstance) {
  app.post("/api/upload", async (req, reply) => {
    const item = await receiveMediaUpload(req, async ({ fields, fileName, ext, kind, tmpPath }) => {
      const assetId = await checkAssetId(fields.assetId || undefined);
      const lat = parseCoordinate(fields.latitude, "latitude", 90);
      const lon = parseCoordinate(fields.longitude, "longitude", 180);
      if (!lat.ok) throw new HttpError(400, lat.error);
      if (!lon.ok) throw new HttpError(400, lon.error);

      const today = new Date().toISOString().slice(0, 10);
      const relPath = `Mobile Uploads/${today}/${Date.now()}-${sanitizeSegment(fileName, `upload${ext}`)}`;
      const { absPath, stat } = await placeUpload(tmpPath, relPath);
      return ingestMediaFile({
        absPath,
        relPath,
        kind,
        fileSize: stat.size,
        modifiedAt: stat.mtime,
        overrideGpsLat: lat.value,
        overrideGpsLon: lon.value,
        explicitAssetId: assetId ?? undefined,
        markReviewed: !!assetId,
      });
    });

    await logAction(req, "media.upload", "MediaItem", item.id, { fileName: item.fileName, viaAssetId: item.assetId });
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
