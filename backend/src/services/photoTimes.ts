import { prisma } from "../db.js";

/** The wall clock a photo's stored metadata shows, moved to the right moment: by the camera's own UTC offset, else the server's time zone. */
export function correctedTime(rawTime: string, offset: unknown): { time: Date; from: "camera" | "server" } {
  const wall = new Date(rawTime); // read as UTC by versions before 2.4.3, so its UTC fields are the camera's clock
  const m = typeof offset === "string" ? /^([+-])(\d{2}):(\d{2})$/.exec(offset.trim()) : null;
  if (m) {
    const minutes = (Number(m[2]) * 60 + Number(m[3])) * (m[1] === "-" ? -1 : 1);
    return { time: new Date(wall.getTime() - minutes * 60_000), from: "camera" };
  }
  const local = new Date(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate(), wall.getUTCHours(), wall.getUTCMinutes(), wall.getUTCSeconds(), wall.getUTCMilliseconds());
  return { time: local, from: "server" };
}

/** When 2.4.3 was installed (its migration ran): photos added since then already have the right time. */
async function fixedSince(): Promise<Date | null> {
  const rows = await prisma.$queryRaw<{ finished_at: number | bigint | string | Date | null }[]>`
    SELECT finished_at FROM _prisma_migrations WHERE migration_name LIKE '%large_files_and_indexes' AND finished_at IS NOT NULL LIMIT 1`;
  const at = rows[0]?.finished_at;
  return at ? new Date(typeof at === "bigint" ? Number(at) : at) : null;
}

/**
 * Photos added before 2.4.3 had the camera's clock stored as if it were UTC,
 * so a 2 pm photo in Brisbane shows as midnight. Each photo's metadata still
 * has the original clock reading, and often the camera's offset. Finds the
 * ones still wrong and, with `apply`, corrects them. Safe to run again: a
 * corrected photo no longer matches its raw reading.
 */
export async function fixPhotoTimes(apply: boolean) {
  const since = await fixedSince();
  const result = { toFix: 0, fixed: 0, fromCamera: 0, fromServer: 0, serverTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, examples: [] as { fileName: string; from: Date; to: Date }[] };
  let cursor: string | undefined;
  for (;;) {
    const rows = await prisma.mediaItem.findMany({
      where: { kind: "PHOTO", capturedAt: { not: null }, rawMetadata: { not: null }, externalId: null, ...(since ? { importedAt: { lt: since } } : {}) },
      select: { id: true, fileName: true, capturedAt: true, rawMetadata: true },
      orderBy: { id: "asc" },
      take: 500,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (!rows.length) return result;
    cursor = rows[rows.length - 1].id;
    for (const row of rows) {
      let raw: Record<string, unknown>;
      try {
        raw = JSON.parse(row.rawMetadata!);
      } catch {
        continue;
      }
      const reading = raw.DateTimeOriginal ?? raw.CreateDate ?? raw.ModifyDate;
      if (typeof reading !== "string" || new Date(reading).getTime() !== row.capturedAt!.getTime()) continue;
      const { time, from } = correctedTime(reading, raw.OffsetTimeOriginal ?? raw.OffsetTime);
      if (Number.isNaN(time.getTime()) || time.getTime() === row.capturedAt!.getTime()) continue;
      result.toFix++;
      result[from === "camera" ? "fromCamera" : "fromServer"]++;
      if (result.examples.length < 5) result.examples.push({ fileName: row.fileName, from: row.capturedAt!, to: time });
      if (apply) {
        await prisma.mediaItem.update({ where: { id: row.id }, data: { capturedAt: time } });
        result.fixed++;
      }
    }
  }
}
