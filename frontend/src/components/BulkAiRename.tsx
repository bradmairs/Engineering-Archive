import { useState } from "react";
import { api } from "../api/client";
import type { FileDocument } from "../api/types";

interface Row {
  file: FileDocument;
  status: "waiting" | "thinking" | "ready" | "renaming" | "done" | "error";
  value: string;
  error?: string;
}

function baseOf(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

/**
 * AI name suggestions for several files at once: asks for each in turn, lets
 * you edit any of them, then renames one or all. Renaming keeps the files in
 * the review queue so folder/type/asset can still be set afterwards.
 */
export default function BulkAiRename({
  files,
  onRenamed,
}: {
  files: FileDocument[];
  onRenamed: (updated: FileDocument) => void;
}) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [running, setRunning] = useState(false);

  const patch = (id: string, change: Partial<Row>) =>
    setRows((prev) => prev?.map((r) => (r.file.id === id ? { ...r, ...change } : r)) ?? null);

  async function suggestAll() {
    const initial: Row[] = files.map((file) => ({ file, status: "waiting", value: baseOf(file.fileName) }));
    setRows(initial);
    setRunning(true);
    for (const row of initial) {
      patch(row.file.id, { status: "thinking" });
      try {
        const { suggestedName } = await api.files.suggestName(row.file.id);
        patch(row.file.id, { status: "ready", value: suggestedName });
      } catch (err) {
        patch(row.file.id, { status: "error", error: (err as Error).message.replace(/^\d+ [^:]*: /, "") });
      }
    }
    setRunning(false);
  }

  async function rename(row: Row) {
    if (!row.value.trim() || row.value.trim() === baseOf(row.file.fileName)) return;
    patch(row.file.id, { status: "renaming" });
    try {
      const updated = await api.files.organize(row.file.id, { baseName: row.value.trim(), needsReview: true });
      patch(row.file.id, { status: "done", file: updated });
      onRenamed(updated);
    } catch (err) {
      patch(row.file.id, { status: "error", error: (err as Error).message.replace(/^\d+ [^:]*: /, "") });
    }
  }

  async function renameAll() {
    for (const row of rows ?? []) if (row.status === "ready") await rename(row);
  }

  if (!rows) {
    return (
      <button type="button" onClick={suggestAll} className="btn-secondary mt-2 text-violet-700 dark:text-violet-300">
        ✨ Suggest names for {files.length} selected
      </button>
    );
  }

  const ready = rows.filter((r) => r.status === "ready").length;
  return (
    <div className="mt-3 rounded-md border border-violet-200 p-2 dark:border-violet-900">
      <div className="mb-2 flex items-center justify-between text-xs">
        <span className="font-semibold text-violet-700 dark:text-violet-300">
          {running ? "Reading files…" : "AI name suggestions — edit, then rename"}
        </span>
        <span className="flex gap-3">
          {!running && ready > 0 && (
            <button type="button" onClick={renameAll} className="text-brand-600 hover:underline">
              Rename all {ready}
            </button>
          )}
          {!running && (
            <button type="button" onClick={() => setRows(null)} className="text-slate-500 hover:underline">
              Close
            </button>
          )}
        </span>
      </div>
      <ul className="space-y-1.5">
        {rows.map((r) => (
          <li key={r.file.id} className="text-xs">
            <p className="truncate text-slate-500">{r.file.fileName}</p>
            <div className="flex items-center gap-1.5">
              <input
                value={r.value}
                disabled={r.status === "thinking" || r.status === "waiting" || r.status === "done"}
                onChange={(e) => patch(r.file.id, { value: e.target.value, status: r.status === "error" ? "ready" : r.status })}
                className="min-w-0 flex-1 rounded border border-slate-300 px-1.5 py-1 dark:border-slate-700 dark:bg-slate-900"
              />
              {r.status === "ready" && (
                <button type="button" onClick={() => rename(r)} className="shrink-0 text-brand-600 hover:underline">
                  Rename
                </button>
              )}
              <span className="w-16 shrink-0 text-right text-slate-500">
                {r.status === "thinking" ? "…" : r.status === "renaming" ? "renaming" : r.status === "done" ? "✓ done" : r.status === "waiting" ? "queued" : ""}
              </span>
            </div>
            {r.error && <p className="text-red-600">{r.error}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}
