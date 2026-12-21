import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";

/**
 * Downloads a point-in-time, internally-consistent copy of the SQLite
 * database — the one thing in this app that isn't already redundantly
 * stored on the NAS (the media/file originals are; the tags, asset
 * assignments, users, audit log, API keys, and saved searches only live
 * here). Uses SQLite's own `VACUUM INTO`, which is guaranteed to produce a
 * complete, non-corrupt snapshot even while the app keeps writing to the
 * live database — a plain file copy could catch a write mid-flight.
 */
export default async function backupRoutes(app: FastifyInstance) {
  app.get("/api/backup", async (req, reply) => {
    const tmpPath = path.join(config.dataDir, `backup-${randomUUID()}.db`);
    try {
      await prisma.$executeRawUnsafe(`VACUUM INTO '${tmpPath}'`);
    } catch (err) {
      req.log.error(err, "backup: VACUUM INTO failed");
      reply.code(500).send({ error: "Backup failed" });
      return;
    }

    const stat = await fs.stat(tmpPath).catch(() => null);
    if (!stat) {
      reply.code(500).send({ error: "Backup failed" });
      return;
    }

    await logAction(req, "backup.download", "Backup", null, { bytes: stat.size });
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    reply.header("Content-Type", "application/octet-stream");
    reply.header("Content-Disposition", `attachment; filename="engineering-archive-backup-${timestamp}.db"`);
    reply.header("Content-Length", String(stat.size));

    const stream = createReadStream(tmpPath);
    stream.on("close", () => {
      fs.unlink(tmpPath).catch(() => undefined);
    });
    return reply.send(stream);
  });
}
