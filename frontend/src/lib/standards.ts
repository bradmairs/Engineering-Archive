import type { StandardsDocument } from "../api/types";

const PREVIEWABLE_EXT = new Set([".pdf", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".txt"]);
const PREVIEWABLE_MIME = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "text/plain",
]);

/** Mirrors the backend's inline-safe list: only these can be shown in the in-app viewer. */
export function canPreview(doc: Pick<StandardsDocument, "filename" | "mimeType">): boolean {
  if (doc.mimeType) return PREVIEWABLE_MIME.has(doc.mimeType.toLowerCase());
  const dot = doc.filename.lastIndexOf(".");
  return dot > -1 && PREVIEWABLE_EXT.has(doc.filename.slice(dot).toLowerCase());
}

function normalize(text: string): string {
  // "AS/NZS 3500.3" and "AS 3500.3" are the same document.
  return text.toLowerCase().replace(/nzs/g, "").replace(/[^a-z0-9]+/g, "");
}

/**
 * Best-effort link from a rule's free-text `document` ("AS/NZS 3500.3") to an
 * uploaded file whose filename or description contains it. Returns the first
 * match, or null — rules never depend on this, it only adds a "View" shortcut.
 */
export function findDocumentForRule<T extends Pick<StandardsDocument, "filename" | "description">>(
  ruleDocument: string | null,
  docs: T[],
): T | null {
  if (!ruleDocument) return null;
  const needle = normalize(ruleDocument);
  if (needle.length < 3) return null;
  return (
    docs.find((d) => normalize(d.filename).includes(needle) || normalize(d.description ?? "").includes(needle)) ??
    null
  );
}

export function formatRuleValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "—";
  if (Array.isArray(value) && value.every((v) => v === null || typeof v !== "object")) {
    return value.map((v) => (typeof v === "string" ? v : JSON.stringify(v))).join(", ");
  }
  if (typeof value === "object") return JSON.stringify(value, null, 1);
  return String(value);
}
