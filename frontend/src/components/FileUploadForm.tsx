import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ChangeEvent, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, apiErrorMessage } from "../api/client";
import { formatBytes } from "../lib/format";

const INPUT = "w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900";

type Status = { state: "waiting" } | { state: "uploading"; progress: number } | { state: "done"; relPath: string } | { state: "failed"; error: string };

/** Uploads drawings, PDFs, spreadsheets and other documents into the files volume. */
export default function FileUploadForm() {
  const queryClient = useQueryClient();
  const { data: assets } = useQuery({ queryKey: ["assets"], queryFn: () => api.assets.list() });
  const { data: facets } = useQuery({ queryKey: ["file-facets"], queryFn: api.files.facets });
  const inputRef = useRef<HTMLInputElement>(null);

  const [files, setFiles] = useState<File[]>([]);
  const [statuses, setStatuses] = useState<Status[]>([]);
  const [folder, setFolder] = useState("");
  const [assetId, setAssetId] = useState("");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [running, setRunning] = useState(false);

  const assetName = assets?.find((a) => a.id === assetId)?.name;
  const today = new Date().toISOString().slice(0, 10);

  function pick(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    setFiles(picked);
    setStatuses(picked.map(() => ({ state: "waiting" })));
  }

  async function uploadAll() {
    setRunning(true);
    for (let i = 0; i < files.length; i++) {
      if (statuses[i]?.state === "done") continue;
      setStatuses((s) => s.map((st, j) => (j === i ? { state: "uploading", progress: 0 } : st)));
      try {
        const doc = await api.files.upload(files[i], {
          folder: folder.trim() || undefined,
          assetId: assetId || undefined,
          category: category || undefined,
          description: description.trim() || undefined,
        }, (progress) => setStatuses((s) => s.map((st, j) => (j === i ? { state: "uploading", progress } : st))));
        setStatuses((s) => s.map((st, j) => (j === i ? { state: "done", relPath: doc.relPath } : st)));
      } catch (err) {
        const error = apiErrorMessage(err, "Upload failed");
        setStatuses((s) => s.map((st, j) => (j === i ? { state: "failed", error } : st)));
      }
    }
    setRunning(false);
    queryClient.invalidateQueries({ queryKey: ["files"] });
    queryClient.invalidateQueries({ queryKey: ["file-facets"] });
    queryClient.invalidateQueries({ queryKey: ["stats"] });
  }

  const done = statuses.filter((s) => s.state === "done").length;
  const failed = statuses.filter((s) => s.state === "failed").length;
  const finished = !running && files.length > 0 && done + failed === files.length;

  return (
    <div className="glass space-y-4 rounded-lg p-4">
      <div>
        <label className="mb-1 block text-xs font-medium text-slate-500">Files</label>
        <input ref={inputRef} type="file" multiple onChange={pick} disabled={running} className="w-full text-sm" />
        <p className="mt-1 text-xs text-slate-500">
          Drawings, PDFs, spreadsheets, documents of any size. A dropped connection carries on where it stopped. Photos and videos use the other tab.
        </p>
      </div>

      {files.length > 0 && (
        <ul className="space-y-1 text-sm">
          {files.map((f, i) => {
            const st = statuses[i];
            return (
              <li key={i} className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate">
                  {f.name} <span className="text-xs text-slate-400">{formatBytes(f.size)}</span>
                </span>
                <span
                  className={`shrink-0 text-xs ${
                    st?.state === "done"
                      ? "text-green-700 dark:text-green-400"
                      : st?.state === "failed"
                        ? "text-red-600 dark:text-red-400"
                        : "text-slate-500"
                  }`}
                  title={st?.state === "done" ? st.relPath : undefined}
                >
                  {st?.state === "uploading"
                    ? st.progress < 1 ? `${Math.round(st.progress * 100)}%` : "Saving…"
                    : st?.state === "done"
                      ? "Uploaded"
                      : st?.state === "failed"
                        ? st.error
                        : ""}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      <div>
        <label className="mb-1 block text-xs font-medium text-slate-500">Folder on the files volume</label>
        <input
          list="upload-folders"
          value={folder}
          onChange={(e) => setFolder(e.target.value)}
          placeholder={`Uploads/${today}`}
          className={INPUT}
        />
        <datalist id="upload-folders">
          {assetName && <option value={assetName} />}
          {facets?.folders.map((f) => <option key={f} value={f} />)}
        </datalist>
        <p className="mt-1 text-xs text-slate-500">
          Pick an existing folder or type a new one. A file with the same name already there is kept — the upload gets
          a "-2" suffix.
        </p>
      </div>

      <div>
        <label className="mb-1 block text-xs font-medium text-slate-500">Asset (optional)</label>
        <select value={assetId} onChange={(e) => setAssetId(e.target.value)} className={INPUT}>
          <option value="">Leave unassigned (sort later in File Review)</option>
          {assets?.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">Type</label>
          <select value={category} onChange={(e) => setCategory(e.target.value)} className={INPUT}>
            <option value="">Guess from extension</option>
            {facets?.categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">Description (optional)</label>
          <input value={description} onChange={(e) => setDescription(e.target.value)} className={INPUT} />
        </div>
      </div>

      <button
        onClick={uploadAll}
        disabled={!files.length || running || done === files.length}
        className="w-full rounded-full bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50 shadow-glow"
      >
        {running
          ? `Uploading… (${done + failed}/${files.length})`
          : failed
            ? `Retry ${failed} failed`
            : `Upload ${files.length || ""} ${files.length === 1 ? "file" : "files"}`.replace(/\s+/g, " ")}
      </button>

      {finished && (
        <div className="text-sm">
          <p className={failed ? "text-amber-700 dark:text-amber-400" : "text-green-700 dark:text-green-400"}>
            {done} uploaded{failed ? `, ${failed} failed (see above)` : ""}.{" "}
            {assetId ? (
              <Link to={`/assets/${assetId}`} className="underline">
                View the asset →
              </Link>
            ) : (
              <Link to="/file-review" className="underline">
                Sort them in File Review →
              </Link>
            )}
          </p>
          <button
            onClick={() => {
              setFiles([]);
              setStatuses([]);
              if (inputRef.current) inputRef.current.value = "";
            }}
            className="mt-1 text-xs text-brand-600 hover:underline"
          >
            Upload more
          </button>
        </div>
      )}
    </div>
  );
}
