import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { prisma } from "../db.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const SCAN_HISTORY_DAYS = 90;

/** Clears what only piles up: expired logins, old scan history, and uploads or backups cut off partway. */
export async function housekeeping(): Promise<void> {
  const now = Date.now();
  await prisma.session.deleteMany({ where: { expiresAt: { lt: new Date(now) } } });
  await prisma.twoFactorChallenge.deleteMany({ where: { expiresAt: { lt: new Date(now) } } });
  await prisma.scanRun.deleteMany({ where: { status: { not: "RUNNING" }, startedAt: { lt: new Date(now - SCAN_HISTORY_DAYS * DAY_MS) } } });

  const leftovers: [string, RegExp, number][] = [
    // Unfinished uploads can be picked up again for a week.
    [path.join(config.mediaRoot, ".incoming"), /\.part$/, 7],
    [path.join(config.filesRoot, ".incoming"), /\.part$/, 7],
    [path.join(config.dataDir, "uploads"), /\.(json|tmp)$/, 7],
    [config.dataDir, /^backup-[0-9a-f-]{36}\.db$/, 1],
  ];
  for (const [dir, pattern, days] of leftovers) {
    for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
      if (!pattern.test(name)) continue;
      const abs = path.join(dir, name);
      const stat = await fs.stat(abs).catch(() => null);
      if (stat && now - stat.mtimeMs > days * DAY_MS) await fs.rm(abs, { force: true });
    }
  }
}
