import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import type { MediaItem } from "../api/types";
import { formatDate } from "../lib/format";

/**
 * Before/after comparison of two photos — side by side, or overlaid with a
 * draggable divider. Opened from a photo ("Compare with…"); the second photo
 * is picked from the same asset's photos.
 */
export default function Compare() {
  const [params, setParams] = useSearchParams();
  const aId = params.get("a");
  const bId = params.get("b");
  const [mode, setMode] = useState<"slider" | "side">("slider");
  const [split, setSplit] = useState(50);
  const [swapped, setSwapped] = useState(false);

  const { data: a } = useQuery({ queryKey: ["media", aId], queryFn: () => api.media.get(aId!), enabled: !!aId });
  const { data: b } = useQuery({ queryKey: ["media", bId], queryFn: () => api.media.get(bId!), enabled: !!bId });
  const { data: siblings } = useQuery({
    queryKey: ["media", { assetId: a?.assetId, compare: true }],
    queryFn: () => api.media.list({ assetId: a!.assetId!, kind: "PHOTO", pageSize: 200 }),
    enabled: !!a?.assetId,
  });

  const choose = (key: "a" | "b", id: string) => {
    const next = new URLSearchParams(params);
    next.set(key, id);
    setParams(next, { replace: true });
  };

  const options = (siblings?.items ?? []).filter((m) => m.id !== aId);
  // Older photo is "before" (capture date, else import date); Swap overrides it.
  const when = (m: MediaItem) => m.capturedAt ?? m.importedAt;
  const byDate = a && b && when(a) > when(b) ? [b, a] : [a, b];
  const [older, newer] = swapped ? [byDate[1], byDate[0]] : byDate;
  const caption = (m?: MediaItem) => (m ? `${m.capturedAt ? formatDate(m.capturedAt) : "Unknown date"} · ${m.fileName}` : "");

  if (!aId) return <p className="text-slate-500">Open a photo and choose "Compare with…" to start.</p>;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Before / after</h1>
          {a?.asset && (
            <Link to={`/assets/${a.asset.id}`} className="text-sm text-brand-600 hover:underline">
              {a.asset.name}
            </Link>
          )}
        </div>
        <div className="flex items-center gap-2">
          <select
            value={bId ?? ""}
            onChange={(e) => choose("b", e.target.value)}
            className="max-w-[18rem] rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
          >
            <option value="">Compare with…</option>
            {options.map((m) => (
              <option key={m.id} value={m.id}>
                {m.capturedAt ? formatDate(m.capturedAt) : "Unknown date"} — {m.fileName}
              </option>
            ))}
          </select>
          {b && (
            <button onClick={() => setSwapped((s) => !s)} className="btn-secondary" title="Swap before and after">
              ⇄ Swap
            </button>
          )}
          <div className="flex rounded-full border border-slate-300 p-0.5 text-sm dark:border-slate-700">
            {(["slider", "side"] as const).map((m) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={`rounded-full px-3 py-1 ${mode === m ? "bg-brand-600 text-white" : "text-slate-600 dark:text-slate-300"}`}
              >
                {m === "slider" ? "Slider" : "Side by side"}
              </button>
            ))}
          </div>
        </div>
      </div>

      {!a?.assetId && a && <p className="mb-3 text-sm text-amber-600">This photo isn't assigned to an asset, so there's nothing to compare it with yet.</p>}

      {!older || !newer ? (
        a && (
          <img src={api.media.originalUrl(a.id)} alt="" className="mx-auto max-h-[70vh] rounded-lg" />
        )
      ) : mode === "side" ? (
        <div className="grid gap-3 md:grid-cols-2">
          {[older, newer].map((m, i) => (
            <figure key={m.id}>
              <img src={api.media.originalUrl(m.id)} alt="" className="w-full rounded-lg object-contain" />
              <figcaption className="mt-1 text-xs text-slate-500">
                <strong>{i === 0 ? "Before" : "After"}</strong> · {caption(m)}
              </figcaption>
            </figure>
          ))}
        </div>
      ) : (
        <figure>
          <div className="relative mx-auto max-w-5xl select-none overflow-hidden rounded-lg bg-black">
            <img src={api.media.originalUrl(newer.id)} alt="" className="block w-full" draggable={false} />
            <img
              src={api.media.originalUrl(older.id)}
              alt=""
              draggable={false}
              className="absolute inset-0 h-full w-full object-cover"
              style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
            />
            <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow" style={{ left: `${split}%` }} />
            <span className="absolute left-2 top-2 rounded bg-black/60 px-2 py-0.5 text-xs text-white">Before</span>
            <span className="absolute right-2 top-2 rounded bg-black/60 px-2 py-0.5 text-xs text-white">After</span>
            <input
              type="range"
              min={0}
              max={100}
              value={split}
              onChange={(e) => setSplit(Number(e.target.value))}
              aria-label="Before/after divider"
              className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
            />
          </div>
          <figcaption className="mt-2 flex justify-between text-xs text-slate-500">
            <span>Before: {caption(older)}</span>
            <span>After: {caption(newer)}</span>
          </figcaption>
        </figure>
      )}
    </div>
  );
}
