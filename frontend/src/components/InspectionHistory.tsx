import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, apiErrorMessage } from "../api/client";
import type { Inspection, MediaItem } from "../api/types";
import { useAuth } from "../lib/AuthContext";
import { CONDITIONS, conditionOf } from "../lib/condition";
import { formatDate } from "../lib/format";

const INPUT = "w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900";
const pad = (n: number) => String(n).padStart(2, "0");
const toDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function Condition({ value }: { value: number | null }) {
  const c = conditionOf(value);
  return c ? (
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${c.className}`}>
      {c.value} · {c.label}
    </span>
  ) : null;
}

function InspectionForm({ assetId, existing, onDone }: { assetId: string; existing?: Inspection; onDone: () => void }) {
  const queryClient = useQueryClient();
  const today = toDay(new Date());
  const [day, setDay] = useState(existing ? toDay(new Date(existing.inspectedAt)) : today);
  const [condition, setCondition] = useState<number | null>(existing?.condition ?? null);
  const [notes, setNotes] = useState(existing?.notes ?? "");
  const [picked, setPicked] = useState<Set<string>>(new Set(existing?.media.map((m) => m.id)));
  const { data: photos } = useQuery({ queryKey: ["media", { assetId, picker: true }], queryFn: () => api.media.list({ assetId, pageSize: 60 }) });
  // Ones already attached stay choosable even when they're too old to be in the latest 60.
  const choices: Pick<MediaItem, "id" | "fileName" | "thumbnailPath">[] = [
    ...(existing?.media ?? []).filter((m) => !photos?.items.some((p) => p.id === m.id)),
    ...(photos?.items ?? []),
  ];

  const save = useMutation({
    mutationFn: () => {
      const unchangedDay = existing && toDay(new Date(existing.inspectedAt)) === day;
      const data = {
        // Midday, so the date reads the same in any nearby time zone; now, if it's today.
        inspectedAt: unchangedDay ? existing.inspectedAt : day === today ? new Date().toISOString() : new Date(`${day}T12:00:00`).toISOString(),
        condition,
        notes: notes.trim() || null,
        mediaIds: [...picked],
      };
      return existing ? api.inspections.update(existing.id, data) : api.inspections.create(assetId, data);
    },
    onSuccess: () => {
      for (const key of ["inspections", "assets", "inspections-due"]) queryClient.invalidateQueries({ queryKey: [key] });
      onDone();
    },
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
      className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800"
    >
      <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
        <label className="block text-xs font-medium text-slate-500">
          Date
          <input type="date" required max={today} value={day} onChange={(e) => setDay(e.target.value)} className={`mt-1 ${INPUT}`} />
        </label>
        <fieldset>
          <legend className="text-xs font-medium text-slate-500">Condition (optional)</legend>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {CONDITIONS.map((c) => (
              <button
                key={c.value}
                type="button"
                aria-pressed={condition === c.value}
                onClick={() => setCondition(condition === c.value ? null : c.value)}
                className={`rounded-full px-2.5 py-1 text-xs font-medium ${c.className} ${condition === c.value ? "ring-2 ring-brand-500" : "opacity-70 hover:opacity-100"}`}
              >
                {c.value} · {c.label}
              </button>
            ))}
          </div>
        </fieldset>
      </div>
      <label className="block text-xs font-medium text-slate-500">
        Notes
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} placeholder="What you found, and anything to follow up" className={`mt-1 ${INPUT}`} />
      </label>
      {!!choices.length && (
        <fieldset>
          <legend className="text-xs font-medium text-slate-500">Photos{picked.size ? ` (${picked.size} chosen)` : " (tap to attach)"}</legend>
          <div className="mt-1 flex max-h-48 flex-wrap gap-1.5 overflow-y-auto">
            {choices.map((m) => (
              <button
                key={m.id}
                type="button"
                title={m.fileName}
                aria-label={m.fileName}
                aria-pressed={picked.has(m.id)}
                onClick={() =>
                  setPicked((prev) => {
                    const next = new Set(prev);
                    if (!next.delete(m.id)) next.add(m.id);
                    return next;
                  })
                }
                className={`h-16 w-16 overflow-hidden rounded-md bg-slate-100 dark:bg-slate-800 ${picked.has(m.id) ? "ring-2 ring-brand-500" : "opacity-70 hover:opacity-100"}`}
              >
                {m.thumbnailPath && <img src={api.media.thumbnailUrl(m.id)} alt="" loading="lazy" className="h-full w-full object-cover" />}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {save.isError && <p className="text-sm text-red-600">{apiErrorMessage(save.error, "Couldn't save the inspection.")}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={save.isPending} className="btn-primary">
          {save.isPending ? "Saving…" : "Save inspection"}
        </button>
        <button type="button" onClick={onDone} className="btn-secondary">
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Every inspection of an asset, newest first, and the form for a new one. */
export default function InspectionHistory({ assetId }: { assetId: string }) {
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const [form, setForm] = useState<"new" | string | null>(null);
  const { data: inspections } = useQuery({ queryKey: ["inspections", assetId], queryFn: () => api.inspections.list(assetId) });
  const remove = useMutation({
    mutationFn: (id: string) => api.inspections.remove(id),
    onSuccess: () => {
      for (const key of ["inspections", "assets", "inspections-due"]) queryClient.invalidateQueries({ queryKey: [key] });
    },
    onError: (err) => window.alert(apiErrorMessage(err, "Couldn't delete it.")),
  });

  return (
    <div className="space-y-3">
      {isAdmin && form !== "new" && (
        <button onClick={() => setForm("new")} className="btn-primary">
          Record an inspection
        </button>
      )}
      {form === "new" && <InspectionForm assetId={assetId} onDone={() => setForm(null)} />}
      {inspections?.length ? (
        <ol className="space-y-3 border-l-2 border-slate-200 pl-4 dark:border-slate-800">
          {inspections.map((i) =>
            form === i.id ? (
              <li key={i.id}>
                <InspectionForm assetId={assetId} existing={i} onDone={() => setForm(null)} />
              </li>
            ) : (
              <li key={i.id} className="text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{formatDate(i.inspectedAt)}</span>
                  <Condition value={i.condition} />
                  {i.createdBy && <span className="text-xs text-slate-500">by {i.createdBy}</span>}
                  {isAdmin && (
                    <span className="ml-auto flex gap-3 text-xs">
                      <button onClick={() => setForm(i.id)} className="text-brand-600 hover:underline">
                        Edit
                      </button>
                      <button
                        onClick={() => window.confirm("Delete this inspection? This can't be undone. Its photos are kept.") && remove.mutate(i.id)}
                        className="text-red-600 hover:underline"
                      >
                        Delete
                      </button>
                    </span>
                  )}
                </div>
                {i.notes && <p className="mt-1 whitespace-pre-wrap">{i.notes}</p>}
                {!!i.media.length && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {i.media.map((m) => (
                      <Link key={m.id} to={`/media/${m.id}`} title={m.fileName} className="h-16 w-16 overflow-hidden rounded-md bg-slate-100 dark:bg-slate-800">
                        {m.thumbnailPath && <img src={api.media.thumbnailUrl(m.id)} alt={m.fileName} loading="lazy" className="h-full w-full object-cover" />}
                      </Link>
                    ))}
                  </div>
                )}
              </li>
            ),
          )}
        </ol>
      ) : (
        inspections && <p className="text-sm text-slate-500">No inspections recorded yet.</p>
      )}
    </div>
  );
}
