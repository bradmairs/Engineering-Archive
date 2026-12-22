import fs from "node:fs/promises";
import nodemailer from "nodemailer";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { volumeOnline } from "../utils/volume.js";
import { inspectionsDue } from "./inspections.js";

type Log = { info: (msg: string) => void; warn: (obj: unknown, msg?: string) => void };

const APP = "Siris Engineering Archive";
const SEND_TIMEOUT_MS = 15_000;
const DISK_LOW = 0.05;

export const alertChannels = () => ({
  ntfy: !!config.alertNtfyUrl,
  email: !!(config.alertEmailTo && config.smtpHost),
});

async function sendNtfy(title: string, message: string) {
  const res = await fetch(config.alertNtfyUrl, {
    method: "POST",
    // Header values are ASCII only; the message itself can be anything.
    headers: {
      Title: `${APP}: ${title}`.replace(/[^\x20-\x7e]/g, "?"),
      ...(config.publicBaseUrl ? { Click: config.publicBaseUrl } : {}),
      ...(config.alertNtfyToken ? { Authorization: `Bearer ${config.alertNtfyToken}` } : {}),
    },
    body: message,
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`the notification service answered ${res.status}`);
}

async function sendEmail(title: string, message: string) {
  const transport = nodemailer.createTransport({
    host: config.smtpHost,
    port: config.smtpPort,
    secure: config.smtpPort === 465,
    ...(config.smtpUser ? { auth: { user: config.smtpUser, pass: config.smtpPassword } } : {}),
    connectionTimeout: SEND_TIMEOUT_MS,
    greetingTimeout: SEND_TIMEOUT_MS,
    socketTimeout: SEND_TIMEOUT_MS,
  });
  await transport.sendMail({
    from: config.smtpFrom,
    to: config.alertEmailTo,
    subject: `${APP}: ${title}`,
    text: `${message}\n\n${config.publicBaseUrl}`,
  });
}

/** Sends to every configured channel. `ok` when at least one took it; `errors` says what the others said. */
export async function notify(title: string, message: string): Promise<{ ok: boolean; errors: string[] }> {
  const channels = alertChannels();
  const jobs: [string, Promise<void>][] = [];
  if (channels.ntfy) jobs.push(["Phone", sendNtfy(title, message)]);
  if (channels.email) jobs.push(["Email", sendEmail(title, message)]);
  const results = await Promise.allSettled(jobs.map(([, job]) => job));
  const errors = results.flatMap((r, i) => (r.status === "rejected" ? [`${jobs[i][0]}: ${(r.reason as Error).message}`] : []));
  return { ok: results.some((r) => r.status === "fulfilled"), errors };
}

/** Records a problem and sends it once. If nothing could send it, the next check tries again. */
export async function raiseAlert(key: string, title: string, message: string): Promise<void> {
  const existing = await prisma.alert.findUnique({ where: { key } });
  const alert = await prisma.alert.upsert({ where: { key }, create: { key, title, message }, update: { title, message } });
  if (existing?.sentAt) return;
  if ((await notify(title, message)).ok) await prisma.alert.update({ where: { key: alert.key }, data: { sentAt: new Date() } });
}

/** The problem is over. Says so if it had been sent. */
export async function clearAlert(key: string, message: string): Promise<void> {
  const alert = await prisma.alert.findUnique({ where: { key } });
  if (!alert) return;
  await prisma.alert.delete({ where: { key } });
  if (alert.sentAt) await notify(`Fixed: ${alert.title}`, message);
}

async function checkVolumes() {
  for (const [key, label, root, known] of [
    ["volume:media", "media", config.mediaRoot, await prisma.mediaItem.count()],
    ["volume:files", "files", config.filesRoot, await prisma.fileDocument.count()],
  ] as const) {
    if (known > 0 && !(await volumeOnline(root))) {
      await raiseAlert(key, `The ${label} folder is offline`, `The archive can't reach its ${label} folder. Check the NAS is on and connected. Nothing has been removed.`);
    } else {
      await clearAlert(key, `The ${label} folder is back.`);
    }
  }
}

async function checkScans() {
  for (const target of ["MEDIA", "FILES"] as const) {
    const last = await prisma.scanRun.findFirst({ where: { target, status: { not: "RUNNING" } }, orderBy: { startedAt: "desc" } });
    const key = `scan:${target}`;
    const reason = last?.status === "FAILED" ? String(JSON.parse(last.errors ?? "[]")[0]?.message ?? "Unknown reason") : null;
    // A restart cutting a scan off is routine, and the offline alert already covers the folder being gone.
    if (reason?.startsWith("Interrupted")) continue;
    const offline = await prisma.alert.findUnique({ where: { key: target === "MEDIA" ? "volume:media" : "volume:files" } });
    if (reason && !offline) await raiseAlert(key, `The ${target === "MEDIA" ? "media" : "files"} scan failed`, reason);
    else if (!reason) await clearAlert(key, "The latest scan finished normally.");
  }
}

async function checkDisks() {
  const disks = new Map<number, { label: string; free: number; path: string }>();
  for (const [label, dir] of [["app data", config.dataDir], ["media", config.mediaRoot], ["files", config.filesRoot]] as const) {
    const [stat, usage] = await Promise.all([fs.stat(dir).catch(() => null), fs.statfs(dir).catch(() => null)]);
    // The same disk under two folders is one problem, not two.
    if (stat && usage?.blocks && !disks.has(stat.dev)) disks.set(stat.dev, { label, free: usage.bavail / usage.blocks, path: dir });
  }
  for (const { label, free } of disks.values()) {
    if (free < DISK_LOW) await raiseAlert(`disk:${label}`, `The ${label} disk is nearly full`, `Only ${(free * 100).toFixed(1)}% is free. Uploads, scans and backups fail once it's full.`);
    else await clearAlert(`disk:${label}`, "There's enough free space again.");
  }
}

/** Newly overdue inspections go out together as one message, once each. */
async function checkInspections() {
  const overdue = (await inspectionsDue()).filter((a) => a.overdue);
  const keyOf = (a: (typeof overdue)[number]) => `inspection:${a.id}:${a.dueAt.toISOString().slice(0, 10)}`;
  const current = new Set(overdue.map(keyOf));
  const stored = await prisma.alert.findMany({ where: { key: { startsWith: "inspection:" } } });
  const stale = stored.filter((s) => !current.has(s.key)).map((s) => s.key);
  if (stale.length) await prisma.alert.deleteMany({ where: { key: { in: stale } } });

  const done = new Set(stored.filter((s) => s.sentAt).map((s) => s.key));
  const fresh = overdue.filter((a) => !done.has(keyOf(a)));
  if (!fresh.length) return;
  const day = (d: Date) => d.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
  for (const a of fresh) {
    const data = { title: "Inspection overdue", message: `${a.name} was due ${day(a.dueAt)}` };
    await prisma.alert.upsert({ where: { key: keyOf(a) }, create: { key: keyOf(a), ...data }, update: data });
  }
  const shown = fresh.slice(0, 20).map((a) => `${a.name}: was due ${day(a.dueAt)}`);
  if (fresh.length > shown.length) shown.push(`…and ${fresh.length - shown.length} more`);
  const title = fresh.length === 1 ? "An inspection is overdue" : `${fresh.length} inspections are overdue`;
  if ((await notify(title, shown.join("\n"))).ok) {
    await prisma.alert.updateMany({ where: { key: { in: fresh.map(keyOf) } }, data: { sentAt: new Date() } });
  }
}

/** Runs every check. Each stands alone, so one that breaks doesn't silence the rest. */
export async function checkAlerts(log: Log): Promise<void> {
  for (const check of [checkVolumes, checkScans, checkDisks, checkInspections]) {
    await check().catch((err) => log.warn({ err }, `Alert check ${check.name} failed`));
  }
}
