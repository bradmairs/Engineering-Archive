import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { api } from "../api/client";
import type { StandardsDocument } from "../api/types";
import { formatBytes } from "../lib/format";

type Status = "queued" | "uploading" | "done" | "skipped" | "failed";

interface Entry {
  key: number;
  file: File;
  status: Status;
  progress: number;
  error?: string;
}

/**
 * Multi-file (and drag-and-drop) upload of reference documents to one
 * standard. Files go up one at a time so a single bad/oversized file fails on
 * its own line without aborting the rest; files already attached (same name
 * and size) are skipped rather than duplicated.
 */
export default function BulkDocumentUpload({
  profileId,
  existing,
}: {
  profileId: string;
  existing: Pick<StandardsDocument, "filename" | "fileSize">[];
}) {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [description, setDescription] = useState("");
  const [dragging, setDragging] = useState(false);
  const [running, setRunning] = useState(false);

  const patch = (key: number, change: Partial<Entry>) =>
    setEntries((prev) => prev.map((e) => (e.key === key ? { ...e, ...change } : e)));

  async function start(files: File[]) {
    if (!files.length || running) return;
    const base = Date.now();
    const batch: Entry[] = files.map((file, i) => ({ key: base + i, file, status: "queued", progress: 0 }));
    setEntries(batch);
    setRunning(true);

    const known = new Set(existing.map((d) => `${d.filename}\0${d.fileSize}`));
    for (const entry of batch) {
      if (known.has(`${entry.file.name}\0${entry.file.size}`)) {
        patch(entry.key, { status: "skipped", error: "Already uploaded" });
        continue;
      }
      patch(entry.key, { status: "uploading" });
      try {
        await api.standards.uploadDocumentWithProgress(profileId, entry.file, description.trim() || undefined, (p) =>
          patch(entry.key, { progress: p }),
        );
        known.add(`${entry.file.name}\0${entry.file.size}`);
        patch(entry.key, { status: "done", progress: 1 });
      } catch (err) {
        patch(entry.key, { status: "failed", error: (err as Error).message });
      }
    }

    setRunning(false);
    queryClient.invalidateQueries({ queryKey: ["standards"] });
    queryClient.invalidateQueries({ queryKey: ["standard-documents"] });
  }

  const done = entries.filter((e) => e.status === "done").length;
  const failed = entries.filter((e) => e.status === "failed").length;
  const skipped = entries.filter((e) => e.status === "skipped").length;
  const finished = entries.length > 0 && !running;

  return (
    <div>
      <div className="mb-2">
        <label className="mb-1 block text-xs font-medium text-slate-500">
          Description for this batch (optional — applied to every file)
        </label>
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          disabled={running}
          className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
        />
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          start([...e.dataTransfer.files]);
        }}
        onClick={() => !running && inputRef.current?.click()}
        className={`cursor-pointer rounded-lg border-2 border-dashed px-4 py-6 text-center text-sm ${
          dragging
            ? "border-brand-500 bg-brand-50 dark:bg-brand-900/20"
            : "border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-900"
        } ${running ? "cursor-not-allowed opacity-60" : ""}`}
      >
        <p className="font-medium">{running ? "Uploading…" : "Drop files here, or click to choose several"}</p>
        <p className="text-xs text-slate-500">PDFs and other specs · up to 100 MB each</p>
        <input
          ref={inputRef}
          type="file"
          multiple
          className="hidden"
          disabled={running}
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            start(files);
          }}
        />
      </div>

      {entries.length > 0 && (
        <div className="mt-3">
          <p className="mb-1 text-xs text-slate-500">
            {running
              ? `Uploading ${done + failed + skipped + 1} of ${entries.length}…`
              : `Finished: ${done} uploaded${skipped ? `, ${skipped} skipped` : ""}${failed ? `, ${failed} failed` : ""}`}
          </p>
          <ul className="max-h-64 space-y-1 overflow-y-auto text-xs">
            {entries.map((e) => (
              <li key={e.key} className="rounded border border-slate-200 px-2 py-1 dark:border-slate-800">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate">
                    {e.file.name} <span className="text-slate-400">({formatBytes(e.file.size)})</span>
                  </span>
                  <span
                    className={`shrink-0 ${
                      e.status === "done"
                        ? "text-emerald-600"
                        : e.status === "failed"
                          ? "text-red-600"
                          : e.status === "skipped"
                            ? "text-amber-600"
                            : "text-slate-500"
                    }`}
                  >
                    {e.status === "uploading"
                      ? `${Math.round(e.progress * 100)}%`
                      : e.status === "done"
                        ? "✓ uploaded"
                        : e.status}
                  </span>
                </div>
                {e.status === "uploading" && (
                  <div className="mt-1 h-1 overflow-hidden rounded bg-slate-200 dark:bg-slate-800">
                    <div className="h-full bg-brand-600 shadow-glow" style={{ width: `${e.progress * 100}%` }} />
                  </div>
                )}
                {e.error && <p className="mt-0.5 text-[11px] text-slate-500">{e.error}</p>}
              </li>
            ))}
          </ul>
          {finished && (
            <button onClick={() => setEntries([])} className="mt-2 text-xs text-brand-600 hover:underline">
              Clear list
            </button>
          )}
        </div>
      )}
    </div>
  );
}
