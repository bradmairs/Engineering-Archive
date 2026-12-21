import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ChangeEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, apiErrorMessage } from "../api/client";
import AssetLinkPicker from "../components/AssetLinkPicker";
import { formatBytes } from "../lib/format";

type Status = { state: "waiting" } | { state: "uploading"; progress: number } | { state: "done"; setId: string } | { state: "failed"; error: string };

/** Uploads one or more drawing-set PDFs; each is split into sheets and named in the background. */
export default function DrawingSetUpload() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: stats } = useQuery({ queryKey: ["stats"], queryFn: api.stats });
  const [files, setFiles] = useState<File[]>([]);
  const [statuses, setStatuses] = useState<Status[]>([]);
  const [links, setLinks] = useState({ typeIds: [] as string[], assetIds: [] as string[] });
  const [running, setRunning] = useState(false);

  function pick(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    setFiles(picked);
    setStatuses(picked.map(() => ({ state: "waiting" })));
  }

  async function uploadAll() {
    setRunning(true);
    const done: string[] = [];
    for (let i = 0; i < files.length; i++) {
      if (statuses[i]?.state === "done") continue;
      setStatuses((s) => s.map((st, j) => (j === i ? { state: "uploading", progress: 0 } : st)));
      try {
        const set = await api.drawingSets.upload(files[i], { assetTypeIds: links.typeIds, assetIds: links.assetIds }, (progress) =>
          setStatuses((s) => s.map((st, j) => (j === i ? { state: "uploading", progress } : st))),
        );
        done.push(set.id);
        setStatuses((s) => s.map((st, j) => (j === i ? { state: "done", setId: set.id } : st)));
      } catch (err) {
        const error = apiErrorMessage(err, "Upload failed");
        setStatuses((s) => s.map((st, j) => (j === i ? { state: "failed", error } : st)));
      }
    }
    setRunning(false);
    queryClient.invalidateQueries({ queryKey: ["drawing-sets"] });
    if (files.length === 1 && done.length === 1) navigate(`/drawings/sets/${done[0]}`);
  }

  const failed = statuses.filter((s) => s.state === "failed").length;
  const uploaded = statuses.filter((s) => s.state === "done").length;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link to="/drawings" className="inline-block text-sm text-brand-600 hover:underline">
        ← Drawings
      </Link>
      <div>
        <h1 className="text-xl font-semibold">Upload drawing sets</h1>
        <p className="text-sm text-slate-500">
          Pick one or more PDF drawing sets. Each is split into one drawing per sheet,{" "}
          {stats?.aiEnabled
            ? "and the AI reads every title block to name the sheets and the set."
            : "named from the drawing number, revision and title it finds in each title block (turn on AI for better names)."}{" "}
          You can check and edit every name afterwards.
        </p>
      </div>

      <section className="glass space-y-3 rounded-lg p-4">
        <input type="file" accept="application/pdf,.pdf" multiple onChange={pick} disabled={running} className="w-full text-sm" />
        {files.length > 0 && (
          <ul className="space-y-1 text-sm">
            {files.map((f, i) => {
              const st = statuses[i];
              return (
                <li key={i} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate">
                    {f.name} <span className="text-xs text-slate-400">{formatBytes(f.size)}</span>
                  </span>
                  {st?.state === "uploading" && <span className="text-xs text-slate-500">{st.progress < 1 ? `${Math.round(st.progress * 100)}%` : "Saving…"}</span>}
                  {st?.state === "failed" && <span className="text-xs text-red-600 dark:text-red-400">{st.error}</span>}
                  {st?.state === "done" && (
                    <Link to={`/drawings/sets/${st.setId}`} className="text-xs text-brand-600 hover:underline">
                      Uploaded — review →
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="glass rounded-lg p-4">
        <h2 className="mb-1 text-sm font-semibold">Link every sheet to (optional)</h2>
        <p className="mb-3 text-xs text-slate-500">Applied to all sheets of every set in this upload; you can change it per set later.</p>
        <AssetLinkPicker typeIds={links.typeIds} assetIds={links.assetIds} onChange={setLinks} />
      </section>

      <button
        onClick={uploadAll}
        disabled={!files.length || running || uploaded === files.length}
        className="w-full rounded-full bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50 shadow-glow"
      >
        {running
          ? `Uploading… (${uploaded + failed}/${files.length})`
          : failed
            ? `Retry ${failed} failed`
            : `Upload ${files.length || ""} ${files.length === 1 ? "set" : "sets"}`.replace(/\s+/g, " ")}
      </button>
      {!running && uploaded > 0 && files.length > 1 && (
        <p className="text-sm text-green-700 dark:text-green-400">
          {uploaded} uploaded — they're being split and named now. Review each from the links above or the{" "}
          <Link to="/drawings" className="underline">
            Drawings page
          </Link>
          .
        </p>
      )}
    </div>
  );
}
