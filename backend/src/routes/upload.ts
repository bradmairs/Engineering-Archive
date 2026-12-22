import type { FastifyInstance } from "fastify";
import { logAction } from "../services/audit.js";
import { receiveFileUpload, UploadError } from "../services/fileUpload.js";
import { receiveMediaUpload } from "../services/mediaUpload.js";
import { saveFile, saveMedia } from "../services/saveUpload.js";

/**
 * Direct capture-from-phone upload for the WebUI (Upload page) — distinct
 * from routes/ingest.ts, which is for external systems authenticating with
 * an API key. This one runs behind the normal session login and files
 * uploads under MEDIA_ROOT/Mobile Uploads/<date>/ so the usual scanner
 * folder-name matching still applies when no asset is chosen up front.
 */
export default async function uploadRoutes(app: FastifyInstance) {
  app.post("/api/upload", async (req, reply) => {
    const item = await receiveMediaUpload(req, saveMedia);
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
    const doc = await saveFile(req, upload);
    return reply.code(201).send(doc);
  });
}
