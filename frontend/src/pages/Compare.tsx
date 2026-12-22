import { useQuery } from "@tanstack/react-query";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import type { MediaItem } from "../api/types";
import { formatDate } from "../lib/format";

const when = (m: MediaItem) => (m.capturedAt ? formatDate(m.capturedAt) : "Unknown date");

/** Two photos of the same thing, over each other with a divider to drag, or side by side. */
export default function Compare() {
  const [params, setParams] = useSearchParams();
  const a = params.get("a") ?? "";
  const b = params.get("b") ?? "";
  const givenAsset = params.get("assetId");
  const [mode, setMode] = useState<"slide" | "side">("slide");
  const [split, setSplit] = useState(50);
  const [ratio, setRatio] = useState(4 / 3);
  const boxRef = useRef<HTMLDivElement>(null);

  const before = useQuery({ queryKey: ["media", a], queryFn: () => api.media.get(a), enabled: !!a });
  const after = useQuery({ queryKey: ["media", b], queryFn: () => api.media.get(b), enabled: !!b });
  const assetId = givenAsset ?? before.data?.assetId ?? undefined;
  const { data: photos } = useQuery({
    queryKey: ["media", { assetId, kind: "PHOTO", compare: true }],
    queryFn: () => api.media.list({ assetId, kind: "PHOTO", pageSize: 200 }),
    enabled: !!assetId,
  });

  // Opened from an asset without choosing: start with its oldest and newest photo.
  useEffect(() => {
    if (a || b || !photos || photos.items.length < 2) return;
    const dated = photos.items.filter((m) => m.capturedAt);
    const from = dated.length > 1 ? dated : photos.items;
    const next = new URLSearchParams(params);
    next.set("a", from[from.length - 1].id);
    next.set("b", from[0].id);
    setParams(next, { replace: true });
  }, [a, b, photos, params, setParams]);

  function choose(which: "a" | "b", id: string) {
    const next = new URLSearchParams(params);
    next.set(which, id);
    setParams(next, { replace: true });
  }

  function drag(e: PointerEvent) {
    if (e.type === "pointermove" && !e.buttons) return;
    const box = boxRef.current?.getBoundingClientRect();
    if (box) setSplit(Math.min(100, Math.max(0, ((e.clientX - box.left) / box.width) * 100)));
  }

  const [first, second] = [before.data, after.data];
  const picker = (which: "a" | "b", label: string, current?: MediaItem) => (
    <div className="min-w-0">
      <p className="mb-1 text-sm">
        <span className="font-medium">{label}</span>
        {current && <span className="text-slate-500"> · {when(current)}</span>}
      </p>
      <div className="flex gap-1.5 overflow-x-auto pb-2">
        {photos?.items.map((m) => (
          <button
            key={m.id}
            onClick={() => choose(which, m.id)}
            title={`${m.fileName}, ${when(m)}`}
            aria-label={`${label}: ${m.fileName}, ${when(m)}`}
            aria-pressed={m.id === current?.id}
            className={`h-14 w-14 shrink-0 overflow-hidden rounded-md bg-slate-100 dark:bg-slate-800 ${m.id === current?.id ? "ring-2 ring-inset ring-brand-500" : "opacity-70 hover:opacity-100"}`}
          >
            {m.thumbnailPath && <img src={api.media.thumbnailUrl(m.id)} alt="" loading="lazy" className="h-full w-full object-cover" />}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      {assetId && (
        <Link to={`/assets/${assetId}`} className="inline-block text-sm text-brand-600 hover:underline">
          ← {first?.asset?.name ?? "Asset"}
        </Link>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">Before and after</h1>
        <div className="flex gap-2">
          <button onClick={() => setMode(mode === "slide" ? "side" : "slide")} className="btn-secondary">
            {mode === "slide" ? "Side by side" : "Slider"}
          </button>
          <button
            onClick={() => {
              const next = new URLSearchParams(params);
              next.set("a", b);
              next.set("b", a);
              setParams(next, { replace: true });
            }}
            className="btn-secondary"
          >
            Swap
          </button>
        </div>
      </div>

      {photos && photos.items.length < 2 && !b && <p className="text-slate-500">This asset needs at least two photos to compare.</p>}

      {first && second && mode === "slide" && (
        <div>
          <div
            ref={boxRef}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              drag(e);
            }}
            onPointerMove={drag}
            className="relative max-h-[70vh] w-full cursor-ew-resize touch-pan-y select-none overflow-hidden rounded-lg bg-black"
            style={{ aspectRatio: ratio }}
          >
            <img src={api.media.previewUrl(second.id)} alt={`After, ${when(second)}`} draggable={false} className="absolute inset-0 h-full w-full object-contain" />
            <img
              src={api.media.previewUrl(first.id)}
              alt={`Before, ${when(first)}`}
              draggable={false}
              onLoad={(e) => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight || 4 / 3)}
              className="absolute inset-0 h-full w-full bg-black object-contain"
              style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
            />
            <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow" style={{ left: `${split}%` }}>
              <span className="absolute left-1/2 top-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-slate-700 shadow-lg">↔</span>
            </div>
            <span className="pointer-events-none absolute left-2 top-2 rounded bg-black/60 px-2 py-0.5 text-xs text-white">{when(first)}</span>
            <span className="pointer-events-none absolute right-2 top-2 rounded bg-black/60 px-2 py-0.5 text-xs text-white">{when(second)}</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={split}
            onChange={(e) => setSplit(Number(e.target.value))}
            aria-label="How much of the before photo to show"
            className="mt-2 w-full accent-brand-600"
          />
        </div>
      )}
      {first && second && mode === "side" && (
        <div className="grid gap-3 sm:grid-cols-2">
          {[first, second].map((m, i) => (
            <figure key={i}>
              <img src={api.media.previewUrl(m.id)} alt={`${i ? "After" : "Before"}, ${when(m)}`} className="max-h-[70vh] w-full rounded-lg bg-black object-contain" />
              <figcaption className="mt-1 text-sm text-slate-500">{when(m)}</figcaption>
            </figure>
          ))}
        </div>
      )}

      {photos && photos.items.length > 1 && (
        <div className="space-y-3">
          {picker("a", "Before", first)}
          {picker("b", "After", second)}
        </div>
      )}
    </div>
  );
}
