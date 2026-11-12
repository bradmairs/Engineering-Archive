import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import archiver from "archiver";
import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";

/**
 * Downloads a point-in-time, internally-consistent copy of the SQLite
 * database — the one thing in this app that isn't already redundantly
 * stored on the NAS (the media/file originals are; the tags, asset
 * assignments, users, audit log, API keys, and saved searches only live
 * here). Uses SQLite's own `VACUUM INTO`, which is guaranteed to produce a
 * complete, non-corrupt snapshot even while the app keeps writing to the
 * live database — a plain file copy could catch a write mid-flight.
 */
async function snapshotDatabase(): Promise<string> {
  const tmpPath = path.join(config.dataDir, `backup-${randomUUID()}.db`);
  await prisma.$executeRawUnsafe(`VACUUM INTO '${tmpPath}'`);
  return tmpPath;
}

async function dirExists(dir: string): Promise<boolean> {
  return fs.stat(dir).then((s) => s.isDirectory(), () => false);
}

export default async function backupRoutes(app: FastifyInstance) {
  // `?full=1` zips everything that only lives in this app's data volume: the
  // database snapshot, generated site visit report PDFs and uploaded
  // standards documents. Thumbnails/OCR caches are regenerated automatically
  // and media/file originals live on the NAS, so neither is included.
  app.get<{ Querystring: { full?: string } }>("/api/backup", async (req, reply) => {
    let tmpPath: string;
    try {
      tmpPath = await snapshotDatabase();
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

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");

    if (req.query.full === "1") {
      const zip = archiver("zip", { zlib: { level: 6 } });
      zip.on("warning", (err) => req.log.warn(err, "backup: zip warning"));
      zip.on("error", (err) => req.log.error(err, "backup: zip failed"));
      zip.on("end", () => fs.unlink(tmpPath).catch(() => undefined));
      zip.file(tmpPath, { name: "archive.db" });
      if (await dirExists(config.reportsDir)) zip.directory(config.reportsDir, "reports");
      if (await dirExists(config.standardsDocsDir)) zip.directory(config.standardsDocsDir, "standards-docs");
      zip.append(
        [
          "Siris Engineering Archive - full backup",
          `Created: ${new Date().toISOString()}`,
          "",
          "archive.db       -> APP_DATA_DIR/archive.db (stop the backend first, then replace the file)",
          "reports/         -> APP_DATA_DIR/reports/",
          "standards-docs/  -> APP_DATA_DIR/standards-docs/",
          "",
          "Thumbnails and OCR caches are rebuilt automatically. Media and file",
          "originals are not included - back up the NAS shares separately.",
          "",
        ].join("\n"),
        { name: "RESTORE.txt" },
      );
      void zip.finalize();
      reply.header("Content-Type", "application/zip");
      reply.header("Content-Disposition", `attachment; filename="engineering-archive-full-backup-${timestamp}.zip"`);
      return reply.send(zip);
    }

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
