export type Parsed<T> = { ok: true; value: T | undefined } | { ok: false; error: string };

/** Optional date input (query/body/form field): absent → undefined, anything unparseable → an error to return as a 400. */
export function parseDate(value: unknown, field: string): Parsed<Date> {
  if (value === undefined || value === null || value === "") return { ok: true, value: undefined };
  if (typeof value !== "string") return { ok: false, error: `${field} must be a date string` };
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return { ok: false, error: `${field} must be a valid date, e.g. 2026-09-30` };
  return { ok: true, value: date };
}

/** Optional coordinate (form field), bounds-checked so a typo can't store a nonsense location. */
export function parseCoordinate(value: unknown, field: string, limit: number): Parsed<number> {
  if (value === undefined || value === null || value === "") return { ok: true, value: undefined };
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(n) || Math.abs(n) > limit) return { ok: false, error: `${field} must be a number between -${limit} and ${limit}` };
  return { ok: true, value: n };
}
