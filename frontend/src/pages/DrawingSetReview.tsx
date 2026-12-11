import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, apiErrorMessage } from "../api/client";
import type { Drawing, DrawingSetDetail } from "../api/types";
import AssetLinkPicker from "../components/AssetLinkPicker";
import { useAuth } from "../lib/AuthContext";

const CELL = "w-full min-w-0 rounded border border-transparent bg-transparent px-1.5 py-1 text-sm hover:border-slate-300 focus:border-brand-400 focus:bg-white focus:outline-none disabled:opacity-60 dark:hover:border-slate-700 dark:focus:bg-slate-900";
const BTN = "rounded-full border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800";

const FIELDS = ["drawingNumber", "title", "revision", "discipline", "status", "drawingDate"] as const;
type Row = Record<(typeof FIELDS)[number], string>;

const toRow = (d: Drawing): Row => ({
  drawingNumber: d.drawingNumber ?? "",
  title: d.title,
  revision: d.revision ?? "",
  discipline: d.discipline ?? "",
  status: d.status ?? "",
  drawingDate: d.drawingDate?.slice(0, 10) ?? "",
});

/** The links every sheet shares, or empty when sheets differ. */
function sharedLinks(set: DrawingSetDetail) {
  const key = (d: Drawing) => JSON.stringify([d.assetTypes.map((t) => t.id).sort(), d.assets.map((a) => a.id).sort()]);
  const same = set.drawings.length > 0 && set.drawings.every((d) => key(d) === key(set.drawings[0]));
  return same
    ? { typeIds: set.drawings[0].assetTypes.map((t) => t.id), assetIds: set.drawings[0].assets.map((a) => a.id), mixed: false }
    : { typeIds: [], assetIds: [], mixed: set.drawings.length > 0 };
}

export default function DrawingSetReview() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const { data: stats } = useQuery({ queryKey: ["stats"], queryFn: api.stats });
  const { data: facets } = useQuery({ queryKey: ["drawing-facets"], queryFn: api.drawings.facets });
  const { data: set, isLoading } = useQuery({
    queryKey: ["drawing-sets", id],
    queryFn: () => api.drawingSets.get(id!),
    refetchInterval: (q) => (q.state.data?.status === "processing" ? 1500 : false),
  });

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [links, setLinks] = useState({ typeIds: [] as string[], assetIds: [] as string[] });
  const [linksTouched, setLinksTouched] = useState(false);
  const [renameFiles, setRenameFiles] = useState(true);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  // Load the form whenever the server's copy changes (after processing, a save, or an AI re-run).
  useEffect(() => {
    if (!set || set.status === "processing") return;
    setName(set.name);
    setDescription(set.description ?? "");
    setRows(Object.fromEntries(set.drawings.map((d) => [d.id, toRow(d)])));
    const shared = sharedLinks(set);
    setLinks({ typeIds: shared.typeIds, assetIds: shared.assetIds });
    setLinksTouched(false);
  }, [set?.updatedAt, set?.status, set?.drawings.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const invalidate = (updated?: DrawingSetDetail) => {
    if (updated) queryClient.setQueryData(["drawing-sets", id], updated);
    queryClient.invalidateQueries({ queryKey: ["drawing-sets"] });
    queryClient.invalidateQueries({ queryKey: ["drawings"] });
    queryClient.invalidateQueries({ queryKey: ["files"] });
  };

  const changedRows = set
    ? set.drawings.filter((d) => rows[d.id] && FIELDS.some((f) => rows[d.id][f] !== toRow(d)[f]))
    : [];
  const dirty =
    !!set && (name.trim() !== set.name || description.trim() !== (set.description ?? "") || changedRows.length > 0 || linksTouched);

  const save = useMutation({
    mutationFn: () =>
      api.drawingSets.update(id!, {
        name: name.trim(),
        description: description.trim() || null,
        renameFiles,
        drawings: changedRows.map((d) => {
          const r = rows[d.id];
          return {
            id: d.id,
            drawingNumber: r.drawingNumber,
            title: r.title,
            revision: r.revision,
            discipline: r.discipline,
            status: r.status,
            drawingDate: r.drawingDate || null,
          };
        }),
        ...(linksTouched ? { assetTypeIds: links.typeIds, assetIds: links.assetIds } : {}),
      }),
    onSuccess: (updated) => {
      invalidate(updated);
      setMessage({ ok: true, text: renameFiles ? "Saved, and files renamed to match." : "Saved." });
    },
    onError: (err) => setMessage({ ok: false, text: apiErrorMessage(err, "Couldn't save.") }),
  });

  const rerunAi = useMutation({
    mutationFn: () => api.drawingSets.renameWithAi(id!),
    onSuccess: (updated) => {
      setMessage(null);
      invalidate(updated);
    },
    onError: (err) => setMessage({ ok: false, text: apiErrorMessage(err, "Couldn't start the AI.") }),
  });

  const remove = useMutation({
    mutationFn: () => api.drawingSets.remove(id!),
    onSuccess: () => {
      invalidate();
      navigate("/drawings");
    },
    onError: (err) => setMessage({ ok: false, text: apiErrorMessage(err, "Couldn't delete the set.") }),
  });

  if (isLoading) return <p className="text-slate-500">Loading…</p>;
  if (!set) return <p className="text-slate-500">Drawing set not found.</p>;

  const processing = set.status === "processing";
  const editable = isAdmin && !processing;
  const pct = set.sheetCount ? Math.round((set.progress / set.sheetCount) * 100) : 0;
  const mixed = sharedLinks(set).mixed;
  const setRow = (rowId: string, field: (typeof FIELDS)[number], value: string) =>
    setRows((r) => ({ ...r, [rowId]: { ...r[rowId], [field]: value } }));

  return (
    <div className="space-y-5">
      <Link to="/drawings" className="inline-block text-sm text-brand-600 hover:underline">
        ← Drawings
      </Link>

      <section className="glass space-y-3 rounded-lg p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Drawing set</p>
            {editable ? (
              <>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  aria-label="Set name"
                  className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-lg font-semibold dark:border-slate-700 dark:bg-slate-900"
                />
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={2}
                  placeholder="Description (optional)"
                  aria-label="Set description"
                  className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
                />
              </>
            ) : (
              <>
                <h1 className="text-xl font-semibold">{set.name}</h1>
                {set.description && <p className="text-sm">{set.description}</p>}
              </>
            )}
            {set.file && (
              <p className="text-xs text-slate-500">
                Original PDF:{" "}
                <a href={api.files.downloadUrl(set.file.id)} className="text-brand-600 hover:underline">
                  {set.file.relPath}
                </a>
              </p>
            )}
          </div>
          {isAdmin && (
            <div className="flex flex-wrap gap-2">
              {stats?.aiEnabled && (
                <button
                  onClick={() => {
                    if (window.confirm("Re-read every sheet with AI and replace their names (and the set's)? Unsaved edits here are lost.")) {
                      rerunAi.mutate();
                    }
                  }}
                  disabled={processing || rerunAi.isPending}
                  className={BTN}
                >
                  Re-run AI naming
                </button>
              )}
              <button
                onClick={() => {
                  if (window.confirm(`Remove "${set.name}" and its ${set.drawings.length} sheets from Drawings? Their files stay in Files.`)) {
                    remove.mutate();
                  }
                }}
                disabled={processing || remove.isPending}
                className="rounded-full border border-red-300 px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:hover:bg-red-950/30"
              >
                Delete set
              </button>
            </div>
          )}
        </div>

        {processing && (
          <div>
            <div className="mb-1 flex justify-between text-sm">
              <span>
                {set.sheetCount
                  ? `Reading sheet ${Math.min(set.progress + 1, set.sheetCount)} of ${set.sheetCount}${stats?.aiEnabled ? " with AI" : ""}…`
                  : "Splitting the PDF into sheets…"}
              </span>
              <span className="text-slate-500">{pct}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div className="h-full rounded-full bg-brand-500 transition-all" style={{ width: `${pct}%` }} />
            </div>
          </div>
        )}
        {set.status === "failed" && (
          <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/30 dark:text-red-400">
            Processing failed: {set.error}
          </p>
        )}
        {set.status === "ready" && (
          <p className="text-xs text-slate-500">
            {set.aiNamed
              ? "Named by AI from each sheet's title block — check the names below and fix anything it got wrong."
              : "Named from the drawing numbers, revisions and titles found in each title block; sheets without one are \"Sheet N\". Edit anything below."}
          </p>
        )}
      </section>

      <section className="glass overflow-x-auto rounded-lg">
        <table className="w-full min-w-[960px] text-sm">
          <thead className="bg-slate-100 text-left text-slate-500 dark:bg-slate-900">
            <tr>
              <th className="w-10 px-2 py-2">#</th>
              <th className="w-40 px-2 py-2">Number</th>
              <th className="px-2 py-2">Title</th>
              <th className="w-16 px-2 py-2">Rev</th>
              <th className="w-32 px-2 py-2">Discipline</th>
              <th className="w-56 px-2 py-2">Status</th>
              <th className="w-36 px-2 py-2">Date</th>
              <th className="w-14 px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {set.drawings.map((d) => {
              const r = rows[d.id] ?? toRow(d);
              const changed = changedRows.some((c) => c.id === d.id);
              return (
                <tr key={d.id} className={`border-t border-slate-100 dark:border-slate-800 ${changed ? "bg-amber-50/60 dark:bg-amber-950/20" : ""}`}>
                  <td className="px-2 py-1 text-slate-500">{d.sheetNumber}</td>
                  {(["drawingNumber", "title", "revision"] as const).map((f) => (
                    <td key={f} className="px-1 py-1">
                      <input
                        value={r[f]}
                        disabled={!editable}
                        onChange={(e) => setRow(d.id, f, e.target.value)}
                        aria-label={`Sheet ${d.sheetNumber} ${f}`}
                        className={`${CELL} ${f === "drawingNumber" ? "font-mono text-xs" : ""}`}
                      />
                    </td>
                  ))}
                  <td className="px-1 py-1">
                    <input list="set-disciplines" value={r.discipline} disabled={!editable} onChange={(e) => setRow(d.id, "discipline", e.target.value)} aria-label={`Sheet ${d.sheetNumber} discipline`} className={CELL} />
                  </td>
                  <td className="px-1 py-1">
                    <input list="set-statuses" value={r.status} disabled={!editable} onChange={(e) => setRow(d.id, "status", e.target.value)} aria-label={`Sheet ${d.sheetNumber} status`} className={CELL} />
                  </td>
                  <td className="px-1 py-1">
                    <input type="date" value={r.drawingDate} disabled={!editable} onChange={(e) => setRow(d.id, "drawingDate", e.target.value)} aria-label={`Sheet ${d.sheetNumber} date`} className={CELL} />
                  </td>
                  <td className="px-2 py-1 text-right">
                    <Link to={`/drawings/${d.id}`} className="text-xs text-brand-600 hover:underline" title={d.file?.relPath}>
                      Open
                    </Link>
                  </td>
                </tr>
              );
            })}
            {!set.drawings.length && (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-slate-500">
                  {processing ? "Sheets appear here as they're read." : "No sheets."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <datalist id="set-disciplines">{facets?.disciplines.map((v) => <option key={v} value={v} />)}</datalist>
        <datalist id="set-statuses">{facets?.statuses.map((v) => <option key={v} value={v} />)}</datalist>
      </section>

      {editable && (
        <section className="glass rounded-lg p-4">
          <h2 className="mb-1 text-sm font-semibold">Asset types and assets for every sheet</h2>
          <p className="mb-3 text-xs text-slate-500">
            {mixed && !linksTouched
              ? "Sheets currently have different links; changing anything here replaces them on every sheet. Leave it untouched to keep each sheet's own."
              : "Changing these replaces the links on every sheet in the set."}
          </p>
          <AssetLinkPicker
            typeIds={links.typeIds}
            assetIds={links.assetIds}
            onChange={(next) => {
              setLinks(next);
              setLinksTouched(true);
            }}
          />
        </section>
      )}

      {editable && (
        <div className="glass sticky bottom-3 flex flex-wrap items-center gap-3 rounded-lg p-3">
          <button
            onClick={() => {
              setMessage(null);
              save.mutate();
            }}
            disabled={!dirty || save.isPending || !name.trim()}
            className="rounded-full bg-brand-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50 shadow-glow"
          >
            {save.isPending ? "Saving…" : changedRows.length ? `Save changes (${changedRows.length} sheet${changedRows.length === 1 ? "" : "s"})` : "Save changes"}
          </button>
          <label className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" checked={renameFiles} onChange={(e) => setRenameFiles(e.target.checked)} />
            Rename files to match (Drawings/&lt;set name&gt;/&lt;number title&gt;.pdf)
          </label>
          {message && (
            <span className={`text-sm ${message.ok ? "text-green-700 dark:text-green-400" : "text-red-600 dark:text-red-400"}`}>{message.text}</span>
          )}
        </div>
      )}
    </div>
  );
}
