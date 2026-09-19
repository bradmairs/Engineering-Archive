/** Quotes a CSV field only when it needs it (contains a comma, quote, or newline). */
function csvField(value: unknown): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

/** Builds a CSV string (with a header row) from an array of same-shaped row objects. */
export function toCsv(columns: string[], rows: Record<string, unknown>[]): string {
  const lines = [columns.map(csvField).join(",")];
  for (const row of rows) {
    lines.push(columns.map((col) => csvField(row[col])).join(","));
  }
  // CRLF is the CSV spec's actual line ending and what Excel expects.
  return lines.join("\r\n") + "\r\n";
}
