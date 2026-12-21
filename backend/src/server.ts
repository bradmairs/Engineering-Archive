import { buildApp } from "./app.js";
import { config } from "./config.js";
import { prisma } from "./db.js";
import { checkAlerts } from "./services/alerts.js";
import { backUpIfDue } from "./services/backups.js";
import { housekeeping } from "./services/housekeeping.js";
import { type ScanTarget, scanFinished, startScan } from "./services/scanner.js";
import { purgeExpiredTrash } from "./services/trash.js";

const app = await buildApp();

await app.listen({ port: config.port, host: "0.0.0.0" });
app.log.info(`Siris Engineering Archive API listening on :${config.port}`);

let cycleRunning = false;

async function triggerScan(label: string) {
  if (cycleRunning) return; // the last one is still going (a large first import, say)
  cycleRunning = true;
  try {
    app.log.info(`Starting ${label} scan`);
    for (const target of ["MEDIA", "FILES"] as ScanTarget[]) {
      try {
        await startScan(target);
        await scanFinished();
      } catch (err) {
        app.log.warn(`${target} scan skipped: ${(err as Error).message}`);
      }
    }

    const { mediaPurged, filesPurged, assetsPurged, failed } = await purgeExpiredTrash();
    if (mediaPurged || filesPurged || assetsPurged || failed) {
      app.log.info(`Purged expired trash: ${mediaPurged} media item(s), ${filesPurged} file(s), ${assetsPurged} asset(s), ${failed} left for next time`);
    }
    await housekeeping();
  } catch (err) {
    app.log.warn({ err }, "Scheduled cleanup failed");
  } finally {
    cycleRunning = false;
  }
}

if (config.scanOnStartup) {
  void triggerScan("startup");
}

if (config.scanIntervalMinutes > 0) {
  setInterval(() => void triggerScan("scheduled"), config.scanIntervalMinutes * 60 * 1000);
}

// Nightly backup and alerts, on their own clock so a long scan can't hold them up.
const MAINTENANCE_MS = 10 * 60 * 1000;
let maintaining = false;
async function maintain() {
  if (maintaining) return;
  maintaining = true;
  try {
    await backUpIfDue(app.log);
    await checkAlerts(app.log);
  } catch (err) {
    app.log.warn({ err }, "Backup/alert check failed");
  } finally {
    maintaining = false;
  }
}
setTimeout(() => void maintain(), 60_000).unref();
setInterval(() => void maintain(), MAINTENANCE_MS);

// `docker stop` / an update sends SIGTERM. Node ignores it as a container's
// main process unless it's handled, so every restart used to wait 10 seconds
// and then be killed mid-request.
let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    app.log.info(`${signal}: finishing up`);
    setTimeout(() => process.exit(0), 8000).unref();
    app
      .close()
      .then(() => prisma.$disconnect())
      .finally(() => process.exit(0));
  });
}
