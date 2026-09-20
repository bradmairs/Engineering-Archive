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

/**
 * Parses CSV text into an array of header-keyed row objects. Handles quoted
 * fields (with embedded commas/newlines/escaped "" quotes) and both CRLF and
 * bare-LF line endings — enough for a file exported by this app itself or by
 * Excel/Google Sheets, not a general-purpose CSV parser.
 */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\r") {
      // handled by the following \n (or ignored if this is a bare \r)
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }

  const nonEmpty = rows.filter((r) => r.some((cell) => cell.trim() !== ""));
  if (!nonEmpty.length) return [];
  const [header, ...dataRows] = nonEmpty;
  return dataRows.map((cells) => {
    const obj: Record<string, string> = {};
    header.forEach((col, i) => {
      obj[col.trim()] = (cells[i] ?? "").trim();
    });
    return obj;
  });
}
