import path from "node:path";
import { createHash } from "node:crypto";
import type { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { requireApiKey } from "../services/apiKeyAuth.js";
import { appendChunk, cancelUpload, CHUNK_SIZE, finishUpload, startUpload, uploadStatus } from "../services/chunkedUploads.js";
import { logAction } from "../services/audit.js";
import { applyChanges, checkSyncId, loadRecord, snapshot } from "../services/sync.js";
import { HttpError } from "../utils/httpError.js";
import { mimeForExt } from "../utils/mime.js";
import { sendDiskFile } from "../utils/sendFile.js";

type ById = { Params: { id: string } };
const LIVE = { deletedAt: null } as const;

/**
 * Two-way sync for My As-Built, behind an API key with the "sync" scope.
 * Described in docs/sync.md; the rules live in services/sync.ts.
 */
export default async function syncRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireApiKey("sync"));
  // Upload pieces are handed on as a stream, never held in memory.
  app.addContentTypeParser("application/octet-stream", (_req, payload, done) => done(null, payload));

  /** Everything in the archive, without the files themselves. Unchanged since last time is a 304. */
  app.get("/api/sync/v1/snapshot", async (req, reply) => {
    const body = JSON.stringify(await snapshot());
    const etag = `W/"${createHash("sha1").update(body).digest("hex")}"`;
    reply.header("ETag", etag).header("Cache-Control", "private, no-cache");
    if (req.headers["if-none-match"] === etag) return reply.code(304).send();
    return reply.type("application/json; charset=utf-8").send(body);
  });

  app.post<{ Body: { changes?: unknown } }>("/api/sync/v1/changes", { bodyLimit: 20 * 1024 * 1024 }, async (req) => ({
    results: await applyChanges(req, req.body.changes),
  }));

  /**
   * Starts sending a photo, video or file the device added, under the device's
   * own id. Answers `exists` with the record when the archive already has it.
   */
  app.post<{ Body: Record<string, unknown> }>("/api/sync/v1/uploads", async (req, reply) => {
    const { kind, sha1 } = req.body;
    const id = checkSyncId(req.body.id);
    if (kind !== "media" && kind !== "file") throw new HttpError(400, "kind must be media or file");
    if (typeof sha1 !== "string" || !/^[0-9a-f]{40}$/.test(sha1)) throw new HttpError(400, "sha1 must be the file's sha1 in lower-case hex");
    const table = kind === "media" ? "media" : "files";

    const query = { where: { id }, select: { checksum: true, deletedAt: true } };
    const mine = kind === "media" ? await prisma.mediaItem.findUnique(query) : await prisma.fileDocument.findUnique(query);
    if (mine && mine.checksum !== sha1) throw new HttpError(409, "That id belongs to a different file");
    if (mine?.deletedAt) {
      const restore = { where: { id }, data: { deletedAt: null } };
      await (kind === "media" ? prisma.mediaItem.update(restore) : prisma.fileDocument.update(restore));
      await logAction(req, `${kind}.restore`, kind === "media" ? "MediaItem" : "FileDocument", id, { via: "sync" });
    }
    const same = { where: { checksum: sha1, ...LIVE }, select: { id: true } };
    const existing = mine ? { id } : kind === "media" ? await prisma.mediaItem.findFirst(same) : await prisma.fileDocument.findFirst(same);
    if (existing) return { status: "exists", record: await loadRecord(table, existing.id) };

    return reply.code(201).send({ status: "send", upload: await startUpload(req.user!.id, req.body, { recordId: id, sha1 }) });
  });

  app.get<ById>("/api/sync/v1/uploads/:id", async (req) => uploadStatus(req.params.id, req.user!.id));

  app.patch<ById & { Body: Readable }>("/api/sync/v1/uploads/:id", { config: { rateLimit: false }, bodyLimit: CHUNK_SIZE * 2 }, async (req, reply) => {
    const offset = Number(req.headers["upload-offset"]);
    if (!Number.isSafeInteger(offset) || offset < 0 || typeof req.body?.pipe !== "function") {
      return reply.code(400).send({ error: "Send the piece as application/octet-stream with an Upload-Offset header" });
    }
    return appendChunk(req.params.id, req.user!.id, offset, req.body);
  });

  app.post<ById>("/api/sync/v1/uploads/:id/finish", async (req) => {
    const saved = (await finishUpload(req, req.params.id)) as { id: string; kind?: string };
    return { status: "ok", record: (await loadRecord("media", saved.id)) ?? (await loadRecord("files", saved.id)) };
  });

  app.delete<ById>("/api/sync/v1/uploads/:id", async (req, reply) => {
    await cancelUpload(req.params.id, req.user!.id);
    return reply.code(204).send();
  });

  // The bytes. Not counted against the per-IP limit: a first sync fetches thousands of thumbnails.
  const unlimited = { config: { rateLimit: false as const } };

  app.get<ById>("/api/sync/v1/media/:id/thumbnail", unlimited, async (req, reply) => {
    const item = await prisma.mediaItem.findFirst({ where: { id: req.params.id, ...LIVE }, select: { thumbnailPath: true } });
    if (!item?.thumbnailPath) throw new HttpError(404, "not found");
    return sendDiskFile(req, reply, path.join(config.thumbnailDir, item.thumbnailPath), { contentType: "image/jpeg" });
  });

  app.get<ById>("/api/sync/v1/media/:id/original", unlimited, async (req, reply) => {
    const item = await prisma.mediaItem.findFirst({ where: { id: req.params.id, ...LIVE }, select: { relPath: true } });
    if (!item) throw new HttpError(404, "not found");
    return sendDiskFile(req, reply, path.join(config.mediaRoot, item.relPath), { contentType: mimeForExt(path.extname(item.relPath)) });
  });

  app.get<ById>("/api/sync/v1/files/:id/content", unlimited, async (req, reply) => {
    const item = await prisma.fileDocument.findFirst({ where: { id: req.params.id, ...LIVE }, select: { relPath: true } });
    if (!item) throw new HttpError(404, "not found");
    return sendDiskFile(req, reply, path.join(config.filesRoot, item.relPath), { contentType: mimeForExt(path.extname(item.relPath)) });
  });

  /** The text read from inside a document, so the device can search it without fetching the file. */
  app.get<ById>("/api/sync/v1/files/:id/text", unlimited, async (req) => {
    const item = await prisma.fileDocument.findFirst({ where: { id: req.params.id, ...LIVE }, select: { ocrText: true } });
    if (!item) throw new HttpError(404, "not found");
    return { text: item.ocrText ?? "" };
  });
}
