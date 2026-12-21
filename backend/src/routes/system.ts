import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { alertChannels, clearAlert, notify } from "../services/alerts.js";
import { logAction } from "../services/audit.js";
import { createBackup, listBackups } from "../services/backups.js";
import { fixPhotoTimes } from "../services/photoTimes.js";

/** Admin-only: how the server is looking after itself (backups, alerts) and one-off repairs. Behind the System page. */
export default async function systemRoutes(app: FastifyInstance) {
  app.get("/api/system", async () => {
    const [alerts, backups] = await Promise.all([prisma.alert.findMany({ orderBy: { since: "desc" } }), listBackups()]);
    return {
      alerts,
      channels: { ...alertChannels(), emailTo: config.alertEmailTo || null },
      backups: { enabled: config.backupEnabled, folder: config.backupDir, hour: config.backupHour, keep: config.backupKeep, files: backups },
    };
  });

  app.post("/api/system/backup", async (req, reply) => {
    const backup = await createBackup();
    await clearAlert("backup", "Backups are working again.");
    await logAction(req, "backup.create", "Backup", null, { name: backup.name, bytes: backup.sizeBytes });
    return reply.code(201).send(backup);
  });

  app.post("/api/system/test-alert", async (_req, reply) => {
    const channels = alertChannels();
    if (!channels.ntfy && !channels.email) return reply.code(400).send({ error: "No alert channel is set up yet. Add one in .env and restart" });
    const { ok, errors } = await notify("Test alert", "Alerts from the Engineering Archive reach you here.");
    if (!ok) return reply.code(502).send({ error: `Couldn't send it. ${errors.join(". ")}` });
    return { errors };
  });

  app.get("/api/system/photo-times", async () => fixPhotoTimes(false));

  app.post("/api/system/photo-times", async (req) => {
    const result = await fixPhotoTimes(true);
    await logAction(req, "media.fix-times", "MediaItem", null, { fixed: result.fixed, timeZone: result.serverTimeZone });
    return result;
  });
}
