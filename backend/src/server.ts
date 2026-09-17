import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { config } from "./config.js";
import apiKeyRoutes from "./routes/apiKeys.js";
import assetRoutes from "./routes/assets.js";
import auditLogRoutes from "./routes/auditLog.js";
import authRoutes from "./routes/auth.js";
import externalRoutes from "./routes/external.js";
import fileRoutes from "./routes/files.js";
import ingestRoutes from "./routes/ingest.js";
import mediaRoutes from "./routes/media.js";
import openapiRoutes from "./routes/openapi.js";
import reportRoutes from "./routes/reports.js";
import savedSearchRoutes from "./routes/savedSearches.js";
import scanRoutes from "./routes/scan.js";
import searchRoutes from "./routes/search.js";
import statsRoutes from "./routes/stats.js";
import tagRoutes from "./routes/tags.js";
import uploadRoutes from "./routes/upload.js";
import userRoutes from "./routes/users.js";
import { ensureAdminUser } from "./services/bootstrapAdmin.js";
import { requireAuth } from "./services/passwordAuth.js";
import { startScan } from "./services/scanner.js";

const app = Fastify({
  logger: {
    transport: { target: "pino-pretty", options: { translateTime: "HH:MM:ss", ignore: "pid,hostname" } },
  },
  // Safe in this app's deployment topology: the backend container is never
  // published to the host/internet directly (docker-compose only `expose`s
  // it on the compose network) — the only way in is through the bundled
  // nginx container, which sets X-Forwarded-For/X-Real-IP from the real
  // connecting client. Without this, every request (and every rate-limit
  // bucket below) would be attributed to nginx's own container IP instead
  // of the actual client.
  trustProxy: true,
});

await app.register(cors, { origin: config.corsOrigin, credentials: true });
await app.register(cookie);
await app.register(multipart, { limits: { fileSize: 100 * 1024 * 1024 } });
await app.register(rateLimit, { max: config.rateLimitMax, timeWindow: config.rateLimitWindow });

await app.register(authRoutes);

// Routes behind the WebUI login. External integrations (SirisAI, APD) don't
// have a browser session — they authenticate with their own API key and
// live outside this group (external/ingest/openapi, below).
await app.register(async (protectedApp) => {
  protectedApp.addHook("preHandler", requireAuth);
  await protectedApp.register(mediaRoutes);
  await protectedApp.register(assetRoutes);
  await protectedApp.register(fileRoutes);
  await protectedApp.register(tagRoutes);
  await protectedApp.register(scanRoutes);
  await protectedApp.register(statsRoutes);
  await protectedApp.register(apiKeyRoutes);
  await protectedApp.register(searchRoutes);
  await protectedApp.register(userRoutes);
  await protectedApp.register(auditLogRoutes);
  await protectedApp.register(savedSearchRoutes);
  await protectedApp.register(reportRoutes);
  await protectedApp.register(uploadRoutes);
});

await app.register(externalRoutes);
await app.register(ingestRoutes);
await app.register(openapiRoutes);

app.get("/api/health", async () => ({ ok: true }));

await ensureAdminUser(app.log);

app.listen({ port: config.port, host: "0.0.0.0" }).then(() => {
  app.log.info(`Engineering Archive API listening on :${config.port}`);
});

async function triggerScan(label: string) {
  app.log.info(`Starting ${label} scan`);
  try {
    const mediaRunId = await startScan("MEDIA");
    await waitForRun(mediaRunId);
  } catch (err) {
    app.log.warn(`Media scan skipped: ${(err as Error).message}`);
  }
  try {
    const filesRunId = await startScan("FILES");
    await waitForRun(filesRunId);
  } catch (err) {
    app.log.warn(`Files scan skipped: ${(err as Error).message}`);
  }
}

async function waitForRun(runId: string) {
  // startScan returns as soon as the run is created; poll until it settles
  // so MEDIA and FILES scans don't race for the shared in-flight lock.
  const { prisma } = await import("./db.js");
  for (;;) {
    const run = await prisma.scanRun.findUnique({ where: { id: runId } });
    if (!run || run.status !== "RUNNING") return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

if (config.scanOnStartup) {
  triggerScan("startup");
}

if (config.scanIntervalMinutes > 0) {
  setInterval(() => triggerScan("scheduled"), config.scanIntervalMinutes * 60 * 1000);
}
