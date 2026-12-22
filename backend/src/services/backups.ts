import { createReadStream, createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { PrismaClient } from "@prisma/client";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { HttpError } from "../utils/httpError.js";
import { volumeOnline } from "../utils/volume.js";
import { clearAlert, raiseAlert } from "./alerts.js";

type Log = { info: (msg: string) => void; warn: (obj: unknown, msg?: string) => void };

const NAME = /^archive-(\d{4}-\d{2}-\d{2})(?:-\d{6})?\.db\.gz$/;
const pad = (n: number) => String(n).padStart(2, "0");
const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** A complete, consistent copy of the live database in a temp file the caller removes. `VACUUM INTO` is safe while the app keeps writing. */
export async function snapshotDatabase(): Promise<string> {
  const tmpPath = path.join(config.dataDir, `backup-${randomUUID()}.db`);
  await prisma.$executeRawUnsafe(`VACUUM INTO '${tmpPath.replace(/'/g, "''")}'`);
  return tmpPath;
}

/** Opens the copy and has SQLite check it: a backup nobody has read isn't one. */
async function verifySnapshot(file: string) {
  const copy = new PrismaClient({ datasourceUrl: `file:${file}` });
  try {
    const [row] = await copy.$queryRawUnsafe<Record<string, string>[]>("PRAGMA quick_check");
    const result = Object.values(row ?? {})[0];
    if (result !== "ok") throw new Error(`The backup copy failed its check: ${result}`);
    await copy.user.count();
  } finally {
    await copy.$disconnect();
  }
}

export interface BackupFile {
  name: string;
  sizeBytes: number;
  createdAt: Date;
}

/** Backups on the volume, newest first. */
export async function listBackups(): Promise<BackupFile[]> {
  const names = await fs.readdir(config.backupDir).catch(() => [] as string[]);
  const files: BackupFile[] = [];
  for (const name of names) {
    if (!NAME.test(name)) continue;
    const stat = await fs.stat(path.join(config.backupDir, name)).catch(() => null);
    if (stat) files.push({ name, sizeBytes: stat.size, createdAt: stat.mtime });
  }
  return files.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

/** The default folder is on the files volume; writing there while it's unmounted would fill the server's own disk and look like a backup. */
async function requireDestination() {
  const inside = !path.relative(config.filesRoot, config.backupDir).startsWith("..");
  if (!inside || (await volumeOnline(config.filesRoot))) return;
  const readable = await fs.access(config.filesRoot).then(() => true, () => false);
  if (readable && !(await prisma.fileDocument.count())) return; // a new, still empty files volume
  throw new HttpError(503, "The files volume looks offline, so there's nowhere to write the backup. Is the NAS connected?");
}

/** Copies saved report PDFs that aren't in the backup folder yet: they live only on the server's own disk, like the database. */
async function copyReports() {
  const to = path.join(config.backupDir, "reports");
  const names = await fs.readdir(config.reportsDir).catch(() => [] as string[]);
  if (!names.length) return;
  await fs.mkdir(to, { recursive: true });
  const have = new Set(await fs.readdir(to));
  for (const name of names) {
    if (have.has(name)) continue;
    await fs.copyFile(path.join(config.reportsDir, name), path.join(to, `${name}.part`));
    await fs.rename(path.join(to, `${name}.part`), path.join(to, name));
  }
}

let running: Promise<BackupFile> | null = null;

/** Writes a checked, compressed copy of the database (and any new reports) to the backup folder, then drops the oldest beyond BACKUP_KEEP. */
export function createBackup(): Promise<BackupFile> {
  running ??= (async () => {
    await requireDestination();
    await fs.mkdir(config.backupDir, { recursive: true });
    const now = new Date();
    const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const name = `archive-${localDate(now)}-${time}.db.gz`;
    const out = path.join(config.backupDir, name);
    const snapshot = await snapshotDatabase();
    try {
      await verifySnapshot(snapshot);
      await pipeline(createReadStream(snapshot), createGzip(), createWriteStream(`${out}.part`));
      await fs.rename(`${out}.part`, out);
    } finally {
      await fs.rm(snapshot, { force: true });
      await fs.rm(`${out}.part`, { force: true });
    }
    await copyReports();
    const all = await listBackups();
    for (const old of all.slice(config.backupKeep)) await fs.rm(path.join(config.backupDir, old.name), { force: true });
    return all.find((b) => b.name === name)!;
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Due once a day from BACKUP_HOUR, or straight away if there's never been one. A server that was off then catches up when it's back. */
export function backupDue(newest: string | undefined, now = new Date()): boolean {
  if (!newest) return true;
  return now.getHours() >= config.backupHour && (NAME.exec(newest)?.[1] ?? "") < localDate(now);
}

export async function backUpIfDue(log: Log): Promise<void> {
  if (!config.backupEnabled) return;
  if (!backupDue((await listBackups())[0]?.name)) return;
  try {
    const { name, sizeBytes } = await createBackup();
    log.info(`Backed up the database: ${name} (${(sizeBytes / 1024 / 1024).toFixed(1)} MB)`);
    await clearAlert("backup", "Backups are working again.");
  } catch (err) {
    log.warn({ err }, "Nightly backup failed");
    await raiseAlert("backup", "Nightly backup failed", err instanceof Error ? err.message : String(err));
  }
}
