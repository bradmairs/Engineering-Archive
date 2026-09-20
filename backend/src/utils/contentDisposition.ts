/**
 * Builds a Content-Disposition value that is safe for any filename.
 *
 * Node refuses to send a header containing characters outside Latin-1 (or
 * CR/LF) and throws ERR_INVALID_CHAR, so interpolating a raw filename turns
 * an en dash, curly apostrophe, emoji or CJK name into a 500. RFC 6266 fixes
 * this with two parameters: an ASCII-only `filename` fallback for old
 * clients, and an RFC 5987 percent-encoded `filename*` carrying the real
 * UTF-8 name, which every current browser prefers.
 */
export function contentDisposition(type: "attachment" | "inline", filename: string): string {
  const fallback =
    filename
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "") // "é" -> "e" rather than "_"
      .replace(/[^\x20-\x7e]/g, "_") // non-printable / non-ASCII, incl. CR and LF
      .replace(/["\\]/g, "_") // would terminate or escape the quoted-string
      .trim() || "download";

  if (!filename) return `${type}; filename="${fallback}"`;

  let encoded: string;
  try {
    encoded = encodeURIComponent(filename).replace(
      /['()*]/g,
      (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
    );
  } catch {
    // Lone surrogates (malformed UTF-16 in a filename) make encodeURIComponent throw.
    return `${type}; filename="${fallback}"`;
  }

  return `${type}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
