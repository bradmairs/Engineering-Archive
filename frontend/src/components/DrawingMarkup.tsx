import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type MouseEvent, type PointerEvent, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, apiErrorMessage } from "../api/client";
import type { DrawingPin, MediaItem } from "../api/types";
import { useAuth } from "../lib/AuthContext";
import { formatDate } from "../lib/format";

const ZOOMS = [1, 1.5, 2, 3, 4];
const INPUT = "w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900";
type Spot = { page: number; x: number; y: number };

/** Picks one photo: the drawing's own assets' photos first, or any by name. */
function PhotoPicker({ assetIds, value, onChange }: { assetIds: string[]; value: DrawingPin["media"]; onChange: (m: DrawingPin["media"]) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const assetId = q ? undefined : assetIds[0];
  const { data } = useQuery({
    queryKey: ["media", { picker: true, assetId, q }],
    queryFn: () => api.media.list({ assetId, q: q || undefined, pageSize: 24 }),
    enabled: open,
  });
  if (value) {
    return (
      <div className="flex items-center gap-2">
        {value.thumbnailPath && <img src={api.media.thumbnailUrl(value.id)} alt="" className="h-14 w-14 rounded-md object-cover" />}
        <span className="min-w-0 flex-1 truncate text-xs">{value.fileName}</span>
        <button type="button" onClick={() => onChange(null)} className="text-xs text-red-600 hover:underline">
          Remove
        </button>
      </div>
    );
  }
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs text-brand-600 hover:underline">
        Attach a photo
      </button>
    );
  }
  return (
    <div className="space-y-1.5">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a photo by file name" aria-label="Find a photo by file name" className={INPUT} />
      <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
        {data?.items.map((m: MediaItem) => (
          <button
            key={m.id}
            type="button"
            title={m.fileName}
            aria-label={m.fileName}
            onClick={() => {
              onChange(m);
              setOpen(false);
            }}
            className="h-14 w-14 overflow-hidden rounded-md bg-slate-100 hover:ring-2 hover:ring-brand-500 dark:bg-slate-800"
          >
            {m.thumbnailPath && <img src={api.media.thumbnailUrl(m.id)} alt="" loading="lazy" className="h-full w-full object-cover" />}
          </button>
        ))}
        {data && !data.items.length && <p className="text-xs text-slate-500">No photos found.</p>}
      </div>
    </div>
  );
}

function PinForm({ drawingId, assetIds, spot, existing, onDone }: { drawingId: string; assetIds: string[]; spot?: Spot; existing?: DrawingPin; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [text, setText] = useState(existing?.text ?? "");
  const [media, setMedia] = useState<DrawingPin["media"]>(existing?.media ?? null);
  const save = useMutation({
    mutationFn: () => {
      const data = { text, mediaId: media?.id ?? null };
      return existing ? api.drawings.pins.update(existing.id, data) : api.drawings.pins.create(drawingId, { ...spot!, ...data });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["drawing-pins", drawingId] });
      onDone();
    },
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
      className="space-y-2 rounded-lg border border-brand-300 p-3 dark:border-brand-800"
    >
      <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} rows={3} placeholder="Note" aria-label="Note" className={INPUT} />
      <PhotoPicker assetIds={assetIds} value={media} onChange={setMedia} />
      {save.isError && <p className="text-xs text-red-600">{apiErrorMessage(save.error, "Couldn't save it.")}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={save.isPending || (!text.trim() && !media)} className="btn-primary">
          Save
        </button>
        <button type="button" onClick={onDone} className="btn-secondary">
          Cancel
        </button>
      </div>
    </form>
  );
}

/** The drawing as a picture with numbered pins on it, and what each says beside it. */
export default function DrawingMarkup({ drawingId, assetIds }: { drawingId: string; assetIds: string[] }) {
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const { data } = useQuery({ queryKey: ["drawing-pins", drawingId], queryFn: () => api.drawings.pins.list(drawingId) });
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [adding, setAdding] = useState(false);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [hideDone, setHideDone] = useState(false);
  const [failed, setFailed] = useState(false);
  const [moving, setMoving] = useState<{ id: string; x: number; y: number; moved: boolean } | null>(null);
  const sheet = useRef<HTMLDivElement>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["drawing-pins", drawingId] });
  const onError = (err: Error) => {
    window.alert(apiErrorMessage(err, "Couldn't save that."));
    refresh();
  };
  const update = useMutation({
    mutationFn: ({ id, ...change }: { id: string; x?: number; y?: number; resolved?: boolean }) => api.drawings.pins.update(id, change),
    onSettled: () => setMoving(null),
    onSuccess: refresh,
    onError,
  });
  const remove = useMutation({ mutationFn: (id: string) => api.drawings.pins.remove(id), onSuccess: refresh, onError });

  if (!data) return <p className="p-6 text-sm text-slate-500">Loading…</p>;
  if (!data.pages) return <p className="p-6 text-sm text-slate-500">Notes can be pinned to PDF drawings.</p>;

  // Numbered across the whole drawing, so "pin 4" means the same whatever is hidden.
  const numbered = data.pins.map((pin, i) => ({ ...pin, number: i + 1 }));
  const visible = numbered.filter((p) => !hideDone || !p.resolved);

  /** Where on the page a click or drag is, as fractions of its size. */
  function at(e: { clientX: number; clientY: number }) {
    const box = sheet.current!.getBoundingClientRect();
    const clamp = (n: number) => Math.min(1, Math.max(0, n));
    return { x: clamp((e.clientX - box.left) / box.width), y: clamp((e.clientY - box.top) / box.height) };
  }

  function place(e: MouseEvent) {
    if (!adding) return;
    setSpot({ page, ...at(e) });
    setAdding(false);
    setSelected(null);
  }

  const drag = (pin: DrawingPin) =>
    isAdmin
      ? {
          onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setMoving({ id: pin.id, x: pin.x, y: pin.y, moved: false });
          },
          onPointerMove: (e: PointerEvent) => {
            if (moving?.id !== pin.id || !e.buttons) return;
            const next = at(e);
            const box = sheet.current!.getBoundingClientRect();
            const far = Math.hypot((next.x - pin.x) * box.width, (next.y - pin.y) * box.height) > 6; // a tap wobbles a little
            if (far || moving.moved) setMoving({ id: pin.id, ...next, moved: true });
          },
          onPointerUp: () => {
            if (moving?.moved) update.mutate({ id: pin.id, x: moving.x, y: moving.y });
            else setMoving(null);
          },
          onPointerCancel: () => setMoving(null),
        }
      : {};

  const dot = (done: boolean, on: boolean) =>
    `flex h-7 w-7 items-center justify-center rounded-full border-2 border-white text-xs font-bold text-white shadow-lg ${done ? "bg-slate-500" : "bg-red-600"} ${on ? "ring-4 ring-brand-400" : ""}`;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-2 text-sm dark:border-slate-800">
        {isAdmin && (
          <button
            onClick={() => {
              setAdding((v) => !v);
              setSpot(null);
            }}
            aria-pressed={adding}
            className="btn-primary"
          >
            {adding ? "Cancel" : "Add a pin"}
          </button>
        )}
        {adding && <span className="text-xs text-slate-500">Tap the spot on the drawing.</span>}
        <span className="ml-auto flex items-center gap-1">
          <button onClick={() => setZoom(ZOOMS[ZOOMS.indexOf(zoom) - 1])} disabled={zoom === ZOOMS[0]} aria-label="Zoom out" className="btn-secondary !px-3">
            −
          </button>
          <span className="w-12 text-center text-xs">{Math.round(zoom * 100)}%</span>
          <button onClick={() => setZoom(ZOOMS[ZOOMS.indexOf(zoom) + 1])} disabled={zoom === ZOOMS[ZOOMS.length - 1]} aria-label="Zoom in" className="btn-secondary !px-3">
            +
          </button>
        </span>
        {data.pages > 1 && (
          <select
            value={page}
            onChange={(e) => {
              setPage(Number(e.target.value));
              setSpot(null);
              setFailed(false);
            }}
            aria-label="Page"
            className="rounded-md border border-slate-300 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
          >
            {Array.from({ length: data.pages }, (_, i) => (
              <option key={i} value={i + 1}>
                Page {i + 1}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="max-h-[75vh] overflow-auto bg-slate-200 dark:bg-slate-800">
        <div ref={sheet} onClick={place} className={`relative ${adding ? "cursor-crosshair" : ""}`} style={{ width: `${zoom * 100}%` }}>
          {failed ? (
            <p className="p-6 text-sm text-slate-500">This page can't be shown. Is the NAS connected?</p>
          ) : (
            <img src={api.drawings.pins.pageUrl(drawingId, page)} alt={`Page ${page} of the drawing`} draggable={false} onError={() => setFailed(true)} className="block w-full select-none bg-white" />
          )}
          {visible
            .filter((p) => p.page === page)
            .map((p) => {
              const pos = moving?.id === p.id ? moving : p;
              return (
                <button
                  key={p.id}
                  {...drag(p)}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelected(p.id);
                    document.getElementById(`pin-${p.id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
                  }}
                  title={p.text || p.media?.fileName}
                  aria-label={`Pin ${p.number}: ${p.text || "photo"}`}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 ${isAdmin ? "touch-none" : ""} ${dot(p.resolved, selected === p.id)}`}
                  style={{ left: `${pos.x * 100}%`, top: `${pos.y * 100}%` }}
                >
                  {p.number}
                </button>
              );
            })}
          {spot?.page === page && (
            <span className={`absolute -translate-x-1/2 -translate-y-1/2 animate-pulse ${dot(false, true)}`} style={{ left: `${spot.x * 100}%`, top: `${spot.y * 100}%` }}>
              +
            </span>
          )}
        </div>
      </div>

      <div className="space-y-3 p-3 text-sm">
        {spot && <PinForm drawingId={drawingId} assetIds={assetIds} spot={spot} onDone={() => setSpot(null)} />}
        {numbered.some((p) => p.resolved) && (
          <label className="flex items-center gap-2 text-xs text-slate-500">
            <input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} /> Hide done
          </label>
        )}
        {!numbered.length && !spot && <p className="text-slate-500">No pins yet.{isAdmin && " Add one to mark a change, a problem or where a photo was taken."}</p>}
        <ul className="space-y-2">
          {visible.map((p) =>
            editing === p.id ? (
              <li key={p.id}>
                <PinForm drawingId={drawingId} assetIds={assetIds} existing={p} onDone={() => setEditing(null)} />
              </li>
            ) : (
              <li key={p.id} id={`pin-${p.id}`} className={`flex gap-3 rounded-lg p-2 ${selected === p.id ? "bg-brand-50 dark:bg-brand-950/40" : ""}`}>
                <button
                  onClick={() => {
                    setPage(p.page);
                    setSelected(p.id);
                  }}
                  aria-label={`Show pin ${p.number} on the drawing`}
                  className={`shrink-0 ${dot(p.resolved, false)}`}
                >
                  {p.number}
                </button>
                <div className="min-w-0 flex-1">
                  {p.text && <p className={`whitespace-pre-wrap break-words ${p.resolved ? "text-slate-500 line-through" : ""}`}>{p.text}</p>}
                  {p.media && (
                    <Link to={`/media/${p.media.id}`} className="mt-1 inline-block">
                      {p.media.thumbnailPath ? <img src={api.media.thumbnailUrl(p.media.id)} alt={p.media.fileName} className="max-h-40 rounded-md" /> : p.media.fileName}
                    </Link>
                  )}
                  <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-slate-500">
                    <span>
                      {p.createdBy ? `${p.createdBy}, ` : ""}
                      {formatDate(p.createdAt)}
                      {data.pages > 1 && `, page ${p.page}`}
                    </span>
                    {isAdmin && (
                      <>
                        <button onClick={() => update.mutate({ id: p.id, resolved: !p.resolved })} className="text-brand-600 hover:underline">
                          {p.resolved ? "Reopen" : "Mark done"}
                        </button>
                        <button onClick={() => setEditing(p.id)} className="text-brand-600 hover:underline">
                          Edit
                        </button>
                        <button onClick={() => window.confirm("Delete this pin? This can't be undone.") && remove.mutate(p.id)} className="text-red-600 hover:underline">
                          Delete
                        </button>
                      </>
                    )}
                  </p>
                </div>
              </li>
            ),
          )}
        </ul>
      </div>
    </div>
  );
}
