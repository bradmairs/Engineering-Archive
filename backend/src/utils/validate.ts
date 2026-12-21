import { prisma } from "../db.js";
import { HttpError } from "./httpError.js";

export type Parsed<T> = { ok: true; value: T | undefined } | { ok: false; error: string };

/** Optional date input (query/body/form field): absent → undefined, anything unparseable → an error to return as a 400. */
export function parseDate(value: unknown, field: string): Parsed<Date> {
  if (value === undefined || value === null || value === "") return { ok: true, value: undefined };
  if (typeof value !== "string") return { ok: false, error: `${field} must be a date string` };
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return { ok: false, error: `${field} must be a valid date, e.g. 2026-09-30` };
  return { ok: true, value: date };
}

/** The end of a date range: a plain date ("2026-09-30") means through the end of that day, not its first instant. */
export function rangeEnd(value: string): Date {
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T23:59:59.999` : value);
}

/** The start of a date range; a plain date is midnight in the server's time zone (TZ), matching rangeEnd. */
export function rangeStart(value: string): Date {
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
}

/** Optional coordinate (form field), bounds-checked so a typo can't store a nonsense location. */
export function parseCoordinate(value: unknown, field: string, limit: number): Parsed<number> {
  if (value === undefined || value === null || value === "") return { ok: true, value: undefined };
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(n) || Math.abs(n) > limit) return { ok: false, error: `${field} must be a number between -${limit} and ${limit}` };
  return { ok: true, value: n };
}

/** An `assetId` to store: undefined = leave alone, null = unassign, otherwise it has to be an asset that isn't in the trash. */
export async function checkAssetId(assetId: unknown): Promise<string | null | undefined> {
  if (assetId === undefined || assetId === null) return assetId;
  const asset =
    typeof assetId === "string" && (await prisma.asset.findFirst({ where: { id: assetId, deletedAt: null }, select: { id: true } }));
  if (!asset) throw new HttpError(400, "assetId doesn't match an asset");
  return asset.id;
}

/** A non-empty list of ids for a bulk action. */
export function checkIds(ids: unknown): string[] {
  if (!Array.isArray(ids) || !ids.length || ids.some((id) => typeof id !== "string")) {
    throw new HttpError(400, "ids must be a list of ids");
  }
  if (ids.length > 5000) throw new HttpError(400, "at most 5000 items at a time");
  return [...new Set(ids as string[])];
}

/** Tag names, trimmed with blanks and repeats dropped. */
export function checkTagNames(tagNames: unknown): string[] {
  if (!Array.isArray(tagNames) || tagNames.some((t) => typeof t !== "string")) throw new HttpError(400, "tagNames must be a list of text");
  return [...new Set((tagNames as string[]).map((t) => t.trim().slice(0, 100)).filter(Boolean))];
}
