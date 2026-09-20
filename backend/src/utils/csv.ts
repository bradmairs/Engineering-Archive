/**
 * Quotes a CSV field only when it needs it (contains a comma, quote, or
 * newline), and defuses spreadsheet formula injection.
 *
 * A text cell starting with = + - @ (or a tab/CR) is executed as a formula
 * when the file is opened in Excel/Sheets/LibreOffice — e.g. a file named
 * `=HYPERLINK("http://evil","click").jpg`. Filenames and asset names here
 * can come from the external ingest API or anyone with write access to the
 * NAS, so they're untrusted. Per OWASP, such cells get a leading `'`, which
 * turns them back into inert text. Only *strings* are touched: numbers (a
 * negative latitude is legitimately "-37.5") are emitted as-is. parseCsv
 * undoes the prefix so an export -> re-import round trip is lossless.
 */
function csvField(value: unknown): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

/** Excel on Windows only decodes a CSV as UTF-8 if it starts with a BOM; without one, "Café – Pump" opens as mojibake. */
const UTF8_BOM = "\uFEFF";

/** Builds a CSV string (with a header row) from an array of same-shaped row objects. */
export function toCsv(columns: string[], rows: Record<string, unknown>[]): string {
  const lines = [columns.map(csvField).join(",")];
  for (const row of rows) {
    lines.push(columns.map((col) => csvField(row[col])).join(","));
  }
  // CRLF is the CSV spec's actual line ending and what Excel expects.
  return UTF8_BOM + lines.join("\r\n") + "\r\n";
}

/**
 * Parses CSV text into an array of header-keyed row objects. Handles quoted
 * fields (with embedded commas/newlines/escaped "" quotes) and both CRLF and
 * bare-LF line endings — enough for a file exported by this app itself or by
 * Excel/Google Sheets, not a general-purpose CSV parser.
 */
export function parseCsv(input: string): Record<string, string>[] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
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
      // Undo toCsv's formula defusal ("'=x" -> "=x"), only when what follows
      // the apostrophe is actually a formula trigger, so ordinary text
      // starting with an apostrophe is left alone.
      obj[col.trim()] = (cells[i] ?? "").trim().replace(/^'(?=[=+\-@\t\r])/, "");
    });
    return obj;
  });
}
