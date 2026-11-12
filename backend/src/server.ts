import { buildApp } from "./app.js";
import { config } from "./config.js";
import { startScan } from "./services/scanner.js";
import { sendReviewDigest } from "./services/notify.js";
import { backfillStandardsText } from "./services/standardsText.js";
import { purgeExpiredTrash } from "./services/trash.js";

const app = await buildApp();

app.listen({ port: config.port, host: "0.0.0.0" }).then(() => {
  app.log.info(`Siris Engineering Archive API listening on :${config.port}`);
  // Index any standards documents uploaded before text search existed.
  void backfillStandardsText(app.log).catch((err) => app.log.warn(err, "standards text backfill failed"));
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

  try {
    const digest = await sendReviewDigest();
    if (digest.sent) app.log.info(`Sent review notification (${digest.media} media, ${digest.files} files)`);
  } catch (err) {
    app.log.warn(`Review notification skipped: ${(err as Error).message}`);
  }

  try {
    const { mediaPurged, assetsPurged, filesPurged } = await purgeExpiredTrash();
    if (mediaPurged || assetsPurged || filesPurged) {
      app.log.info(
        `Purged expired trash: ${mediaPurged} media item(s), ${assetsPurged} asset(s), ${filesPurged} file(s)`,
      );
    }
  } catch (err) {
    app.log.warn(`Trash purge skipped: ${(err as Error).message}`);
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
