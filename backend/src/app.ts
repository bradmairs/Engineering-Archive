import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance } from "fastify";
import { config } from "./config.js";
import apiKeyRoutes from "./routes/apiKeys.js";
import assetRoutes from "./routes/assets.js";
import auditLogRoutes from "./routes/auditLog.js";
import authRoutes from "./routes/auth.js";
import backupRoutes from "./routes/backup.js";
import chunkedUploadRoutes from "./routes/chunkedUploads.js";
import drawingPinRoutes from "./routes/drawingPins.js";
import drawingSetRoutes from "./routes/drawingSets.js";
import drawingRoutes from "./routes/drawings.js";
import externalRoutes from "./routes/external.js";
import fileRoutes from "./routes/files.js";
import inspectionRoutes from "./routes/inspections.js";
import ingestRoutes from "./routes/ingest.js";
import mediaRoutes from "./routes/media.js";
import noteLinkRoutes from "./routes/noteLinks.js";
import openapiRoutes from "./routes/openapi.js";
import publicShareRoutes from "./routes/publicShare.js";
import reportRoutes from "./routes/reports.js";
import savedSearchRoutes from "./routes/savedSearches.js";
import scanRoutes from "./routes/scan.js";
import searchRoutes from "./routes/search.js";
import shareLinkRoutes from "./routes/shareLinks.js";
import statsRoutes from "./routes/stats.js";
import syncRoutes from "./routes/sync.js";
import systemRoutes from "./routes/system.js";
import tagRoutes from "./routes/tags.js";
import trashRoutes from "./routes/trash.js";
import uploadRoutes from "./routes/upload.js";
import userRoutes from "./routes/users.js";
import { ensureAdminUser } from "./services/bootstrapAdmin.js";
import { failInterruptedSets } from "./services/drawingSets.js";
import { removeRetiredStandardsDocs } from "./services/retiredStandards.js";
import { cleanStoredSuggestedNames } from "./services/suggestedNames.js";
import { failInterruptedScans } from "./services/scanner.js";
import { errorHandler } from "./utils/errorHandler.js";
import { trustProxyHops } from "./utils/trustProxy.js";
import { blockViewerWrites, requireAdmin, requireAuth } from "./services/passwordAuth.js";

/**
 * Builds and fully registers the Fastify app — everything server.ts used to
 * do inline at import time, minus actually listening on a port or kicking
 * off a filesystem scan. Split out so tests can build a real app instance
 * (route registration, auth, rate limiting — the lot) and drive it with
 * app.inject() instead of a live HTTP server.
 */
export async function buildApp(opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      opts.logger === false
        ? false
        : { transport: { target: "pino-pretty", options: { translateTime: "HH:MM:ss", ignore: "pid,hostname" } } },
    // See server.ts's own comment on this — same reasoning applies to every
    // instance this factory builds, test or production.
    trustProxy: trustProxyHops(config.trustProxyHops),
  });

  await app.register(cors, { origin: config.corsOrigin, credentials: true });
  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: 100 * 1024 * 1024 } });
  await app.register(rateLimit, { max: config.rateLimitMax, timeWindow: config.rateLimitWindow });

  app.setErrorHandler(errorHandler);
  // Handlers can rely on a JSON object body: none at all counts as empty, and a list or bare value is refused.
  app.addHook("preValidation", async (req, reply) => {
    if (req.method === "GET" || req.method === "HEAD" || req.isMultipart()) return;
    if (req.body === undefined || req.body === null) req.body = {};
    else if (typeof req.body !== "object" || Array.isArray(req.body)) return reply.code(400).send({ error: "Expected a JSON object" });
  });

  await app.register(authRoutes);

  // Routes behind the WebUI login. External integrations (SirisAI, APD) don't
  // have a browser session — they authenticate with their own API key and
  // live outside this group (external/ingest/openapi, below).
  await app.register(async (protectedApp) => {
    protectedApp.addHook("preHandler", requireAuth);
    // Blanket read-only enforcement for "viewer" accounts: every route in this
    // group that isn't a GET is blocked, rather than hand-checking role in
    // each individual mutating handler.
    protectedApp.addHook("preHandler", blockViewerWrites);
    await protectedApp.register(mediaRoutes);
    await protectedApp.register(assetRoutes);
    await protectedApp.register(fileRoutes);
    await protectedApp.register(tagRoutes);
    await protectedApp.register(scanRoutes);
    await protectedApp.register(statsRoutes);
    await protectedApp.register(searchRoutes);
    await protectedApp.register(savedSearchRoutes);
    await protectedApp.register(reportRoutes);
    await protectedApp.register(uploadRoutes);
    await protectedApp.register(chunkedUploadRoutes);
    await protectedApp.register(drawingRoutes);
    await protectedApp.register(drawingSetRoutes);
    await protectedApp.register(drawingPinRoutes);
    await protectedApp.register(noteLinkRoutes);
    await protectedApp.register(inspectionRoutes);

    // Admin-only, regardless of HTTP method — these expose or manage things
    // (other people's logins, security-sensitive audit history, integration
    // API keys, raw database backups, the trash, guest share links) a
    // read-only viewer shouldn't see at all, not just be unable to change.
    await protectedApp.register(async (adminApp) => {
      adminApp.addHook("preHandler", requireAdmin);
      await adminApp.register(userRoutes);
      await adminApp.register(auditLogRoutes);
      await adminApp.register(apiKeyRoutes);
      await adminApp.register(backupRoutes);
      await adminApp.register(trashRoutes);
      await adminApp.register(systemRoutes);
      await adminApp.register(shareLinkRoutes);
    });
  });

  await app.register(externalRoutes);
  await app.register(ingestRoutes);
  await app.register(syncRoutes);
  await app.register(openapiRoutes);
  // Unauthenticated by design — looked up by an unguessable share token
  // instead of a session/API key (see routes/publicShare.ts).
  await app.register(publicShareRoutes);

  app.get("/api/health", async () => ({ ok: true }));

  await ensureAdminUser(app.log);
  await cleanStoredSuggestedNames()
    .then((n) => n && app.log.info(`Removed "unsorted" from ${n} stored suggested filenames`))
    .catch((err) => app.log.warn({ err }, "suggested-name cleanup failed"));
  await removeRetiredStandardsDocs()
    .then((n) => n && app.log.info(`Standards were removed in 2.0.0: deleted ${n} old reference document(s) from standards-docs`))
    .catch((err) => app.log.warn({ err }, "removing old standards documents failed"));
  await failInterruptedScans()
    .then((n) => n && app.log.warn(`${n} scan(s) were running at shutdown; marked failed`))
    .catch((err) => app.log.warn({ err }, "checking interrupted scans failed"));
  await failInterruptedSets()
    .then((n) => n && app.log.warn(`${n} drawing set(s) were mid-processing at shutdown; marked failed`))
    .catch((err) => app.log.warn({ err }, "checking interrupted drawing sets failed"));

  return app;
}
