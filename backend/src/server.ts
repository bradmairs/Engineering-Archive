import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import Fastify from "fastify";
import { config } from "./config.js";
import apiKeyRoutes from "./routes/apiKeys.js";
import assetRoutes from "./routes/assets.js";
import externalRoutes from "./routes/external.js";
import fileRoutes from "./routes/files.js";
import ingestRoutes from "./routes/ingest.js";
import mediaRoutes from "./routes/media.js";
import openapiRoutes from "./routes/openapi.js";
import scanRoutes from "./routes/scan.js";
import searchRoutes from "./routes/search.js";
import statsRoutes from "./routes/stats.js";
import tagRoutes from "./routes/tags.js";
import { startScan } from "./services/scanner.js";

const app = Fastify({
  logger: {
    transport: { target: "pino-pretty", options: { translateTime: "HH:MM:ss", ignore: "pid,hostname" } },
  },
});

await app.register(cors, { origin: config.corsOrigin });
await app.register(multipart, { limits: { fileSize: 100 * 1024 * 1024 } });

await app.register(mediaRoutes);
await app.register(assetRoutes);
await app.register(fileRoutes);
await app.register(tagRoutes);
await app.register(scanRoutes);
await app.register(statsRoutes);
await app.register(apiKeyRoutes);
await app.register(externalRoutes);
await app.register(ingestRoutes);
await app.register(openapiRoutes);
await app.register(searchRoutes);

app.get("/api/health", async () => ({ ok: true }));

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
