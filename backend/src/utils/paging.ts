/** A whole number from a query string, clamped to [min, max]; anything unparseable falls back rather than reaching the database as NaN. */
export function intParam(value: unknown, fallback: number, min: number, max: number): number {
  const n = Math.trunc(Number(value ?? fallback));
  return Math.min(max, Math.max(min, Number.isFinite(n) ? n : fallback));
}

export function parsePaging(query: { page?: string; pageSize?: string }, defaultSize: number) {
  const page = intParam(query.page, 1, 1, 1_000_000);
  const pageSize = intParam(query.pageSize, defaultSize, 1, 200);
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
}
