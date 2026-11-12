import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import type { FastifyInstance } from "fastify";
import { config, PHOTO_EXTENSIONS, VIDEO_EXTENSIONS } from "../config.js";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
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
    // The file is streamed to a temp name *inside* the parts loop: moving on
    // to the next part without draining the file stalls the request once the
    // file is bigger than the stream buffer (~64 KB), and the browser sends
    // the file before the other fields. It's renamed into place once the
    // fields have been validated.
    const fields: Record<string, string> = {};
    let saved: { tmpPath: string; filename: string; ext: string } | null = null;
    const tmpDir = path.join(config.mediaRoot, "Mobile Uploads", ".incoming");

    try {
      for await (const part of req.parts()) {
        if (part.type !== "file") {
          fields[part.fieldname] = String(part.value);
          continue;
        }
        if (saved) {
          part.file.resume();
          continue;
        }
        const ext = path.extname(part.filename || "").toLowerCase() || ".jpg";
        await fs.mkdir(tmpDir, { recursive: true });
        const tmpPath = path.join(tmpDir, `${randomUUID()}${ext}`);
        await pipeline(part.file, createWriteStream(tmpPath));
        if (part.file.truncated) {
          await fs.unlink(tmpPath).catch(() => undefined);
          return reply.code(413).send({ error: "File is larger than the 100 MB upload limit" });
        }
        saved = { tmpPath, filename: part.filename || `upload${ext}`, ext };
      }
    } catch (err) {
      if (saved) await fs.unlink(saved.tmpPath).catch(() => undefined);
      if ((err as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") {
        return reply.code(413).send({ error: "File is larger than the 100 MB upload limit" });
      }
      throw err;
    }

    if (!saved) {
      return reply.code(400).send({ error: "No file uploaded (expected a 'file' part)" });
    }
    const discard = () => fs.unlink(saved!.tmpPath).catch(() => undefined);

    const { assetId, latitude, longitude, notes, clientUploadId } = fields;

    // Offline-queued uploads carry a client-generated id, so a retry after a
    // dropped connection returns the item from the first attempt instead of
    // creating a duplicate.
    if (clientUploadId) {
      const existing = await prisma.mediaItem.findUnique({
        where: { externalSource_externalId: { externalSource: "upload", externalId: clientUploadId } },
        include: { asset: true },
      });
      if (existing) {
        await discard();
        return reply.code(200).send(existing);
      }
    }

    let explicitAssetId: string | undefined;
    if (assetId) {
      const asset = await prisma.asset.findUnique({ where: { id: assetId } });
      if (!asset) {
        await discard();
        return reply.code(400).send({ error: `assetId '${assetId}' does not exist` });
      }
      explicitAssetId = assetId;
    }

    const kind = PHOTO_EXTENSIONS.has(saved.ext) ? "PHOTO" : VIDEO_EXTENSIONS.has(saved.ext) ? "VIDEO" : null;
    if (!kind) {
      await discard();
      return reply.code(400).send({ error: `Unsupported file type '${saved.ext}'` });
    }

    const lat = latitude ? Number(latitude) : undefined;
    const lon = longitude ? Number(longitude) : undefined;
    if ((lat !== undefined && !Number.isFinite(lat)) || (lon !== undefined && !Number.isFinite(lon))) {
      await discard();
      return reply.code(400).send({ error: "latitude/longitude must be numbers" });
    }

    const today = new Date().toISOString().slice(0, 10);
    const fileName = `${Date.now()}-${sanitizeSegment(saved.filename)}`;
    const relPath = ["Mobile Uploads", today, fileName].join("/");
    const absPath = path.join(config.mediaRoot, relPath);

    await fs.mkdir(path.dirname(absPath), { recursive: true });
    await fs.rename(saved.tmpPath, absPath);
    const stat = await fs.stat(absPath);

    const item = await ingestMediaFile({
      absPath,
      relPath,
      kind,
      fileSize: stat.size,
      modifiedAt: stat.mtime,
      overrideGpsLat: lat,
      overrideGpsLon: lon,
      explicitAssetId,
      markReviewed: explicitAssetId !== undefined,
      ...(clientUploadId ? { externalSource: "upload", externalId: clientUploadId.slice(0, 100) } : {}),
    });

    const trimmedNotes = notes?.trim().slice(0, 4000);
    const result = trimmedNotes
      ? await prisma.mediaItem.update({ where: { id: item.id }, data: { notes: trimmedNotes }, include: { asset: true } })
      : item;

    await logAction(req, "media.upload", "MediaItem", item.id, { fileName: item.fileName, viaAssetId: explicitAssetId });

    return reply.code(201).send(result);
  });
}
