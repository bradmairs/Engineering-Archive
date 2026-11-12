import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import type { DefectSeverity, DefectStatus } from "../api/types";
import { useAuth } from "../lib/AuthContext";
import { SEVERITIES, SEVERITY_STYLE, STATUSES, STATUS_STYLE } from "../lib/defects";
import { formatDate } from "../lib/format";

/**
 * Defects for one photo or one asset: list with inline status changes, plus
 * (for admins) a small form to log a new one. Logged from a photo, a defect
 * picks up the photo's asset and location automatically.
 */
export default function DefectsPanel({ mediaItemId, assetId }: { mediaItemId?: string; assetId?: string }) {
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const params = mediaItemId ? { mediaItemId } : { assetId };
  const { data: defects } = useQuery({ queryKey: ["defects", params], queryFn: () => api.defects.list(params) });

  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [severity, setSeverity] = useState<DefectSeverity>("medium");

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["defects"] });
    queryClient.invalidateQueries({ queryKey: ["timeline"] });
    queryClient.invalidateQueries({ queryKey: ["stats"] });
  };

  const create = useMutation({
    mutationFn: () =>
      api.defects.create({
        title: title.trim(),
        description: description.trim() || null,
        severity,
        ...(mediaItemId ? { mediaItemId } : { assetId }),
      }),
    onSuccess: () => {
      setTitle("");
      setDescription("");
      setSeverity("medium");
      setOpen(false);
      invalidate();
    },
    onError: (err: Error) => window.alert(err.message),
  });

  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: DefectStatus }) => api.defects.update(id, { status }),
    onSuccess: invalidate,
  });

  const remove = useMutation({ mutationFn: (id: string) => api.defects.remove(id), onSuccess: invalidate });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (title.trim()) create.mutate();
  }

  return (
    <div className="rounded-lg border border-red-200/70 bg-red-50/40 p-3 text-sm dark:border-red-900/60 dark:bg-red-950/20">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wide text-red-700 dark:text-red-400">
          Defects{defects?.length ? ` (${defects.length})` : ""}
        </span>
        {isAdmin && !open && (
          <button onClick={() => setOpen(true)} className="text-xs text-brand-600 hover:underline">
            + Log defect
          </button>
        )}
      </div>

      {open && (
        <form onSubmit={submit} className="mb-3 space-y-2">
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="What's wrong? e.g. Corrosion on discharge flange"
            className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
          />
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            placeholder="Details (optional)"
            className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
          />
          <div className="flex items-center gap-2">
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value as DefectSeverity)}
              className="rounded-md border border-slate-300 px-2 py-1 text-sm dark:border-slate-700 dark:bg-slate-900"
            >
              {SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {s} severity
                </option>
              ))}
            </select>
            <button type="submit" disabled={!title.trim() || create.isPending} className="btn-primary">
              Save
            </button>
            <button type="button" onClick={() => setOpen(false)} className="text-xs text-slate-500 hover:underline">
              Cancel
            </button>
          </div>
        </form>
      )}

      {!defects?.length ? (
        !open && <p className="text-xs text-slate-500">No defects logged.</p>
      ) : (
        <ul className="space-y-2">
          {defects.map((d) => (
            <li key={d.id} className="rounded-md bg-white/70 p-2 dark:bg-slate-900/60">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className={`mr-1.5 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${SEVERITY_STYLE[d.severity]}`}>
                    {d.severity}
                  </span>
                  <span className="font-medium">{d.title}</span>
                  {d.description && <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">{d.description}</p>}
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    {formatDate(d.createdAt)}
                    {d.createdBy ? ` · ${d.createdBy}` : ""}
                    {!mediaItemId && d.mediaItem && (
                      <>
                        {" · "}
                        <Link to={`/media/${d.mediaItem.id}`} className="hover:underline">
                          photo
                        </Link>
                      </>
                    )}
                    {mediaItemId && d.asset && (
                      <>
                        {" · "}
                        <Link to={`/assets/${d.asset.id}`} className="hover:underline">
                          {d.asset.name}
                        </Link>
                      </>
                    )}
                  </p>
                </div>
                {isAdmin ? (
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <select
                      value={d.status}
                      onChange={(e) => setStatus.mutate({ id: d.id, status: e.target.value as DefectStatus })}
                      className={`rounded border border-slate-200 bg-transparent px-1 py-0.5 text-xs font-medium dark:border-slate-700 ${STATUS_STYLE[d.status]}`}
                    >
                      {STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() => window.confirm(`Delete defect "${d.title}"?`) && remove.mutate(d.id)}
                      className="text-[11px] text-slate-400 hover:text-red-600"
                    >
                      delete
                    </button>
                  </div>
                ) : (
                  <span className={`shrink-0 text-xs font-medium ${STATUS_STYLE[d.status]}`}>{d.status}</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
