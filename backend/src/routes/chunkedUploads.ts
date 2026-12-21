import type { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { appendChunk, cancelUpload, CHUNK_SIZE, finishUpload, startUpload, uploadStatus } from "../services/chunkedUploads.js";

/**
 * Resumable uploads for the web app: start, send pieces, finish. See
 * services/chunkedUploads.ts. Each upload belongs to the login that started it.
 */
export default async function chunkedUploadRoutes(app: FastifyInstance) {
  // Handed on as a stream, never held in memory.
  app.addContentTypeParser("application/octet-stream", (_req, payload, done) => done(null, payload));

  app.post<{ Body: Record<string, unknown> }>("/api/uploads", async (req, reply) =>
    reply.code(201).send(await startUpload(req.user!.id, req.body)),
  );

  app.get<{ Params: { id: string } }>("/api/uploads/:id", async (req) => uploadStatus(req.params.id, req.user!.id));

  // Not counted against the per-IP limit: a fast connection sends hundreds of pieces a minute.
  app.patch<{ Params: { id: string }; Body: Readable }>(
    "/api/uploads/:id",
    { config: { rateLimit: false }, bodyLimit: CHUNK_SIZE * 2 },
    async (req, reply) => {
      const offset = Number(req.headers["upload-offset"]);
      if (!Number.isSafeInteger(offset) || offset < 0 || typeof req.body?.pipe !== "function") {
        return reply.code(400).send({ error: "Send the piece as application/octet-stream with an Upload-Offset header" });
      }
      return appendChunk(req.params.id, req.user!.id, offset, req.body);
    },
  );

  app.post<{ Params: { id: string } }>("/api/uploads/:id/finish", async (req) => finishUpload(req, req.params.id));

  app.delete<{ Params: { id: string } }>("/api/uploads/:id", async (req, reply) => {
    await cancelUpload(req.params.id, req.user!.id);
    return reply.code(204).send();
  });
}
