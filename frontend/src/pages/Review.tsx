import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import type { MediaItem } from "../api/types";
import { formatDate, formatDateTime } from "../lib/format";

export default function Review() {
  const queryClient = useQueryClient();
  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ["review-queue"],
    queryFn: () => api.media.list({ needsReview: true, pageSize: 50 }),
  });
  const { data: assets } = useQuery({ queryKey: ["assets"], queryFn: () => api.assets.list() });

  const [queue, setQueue] = useState<MediaItem[] | null>(null);
  const [initialCount, setInitialCount] = useState(0);
  const [selectedAssetId, setSelectedAssetId] = useState("");

  useEffect(() => {
    if (data && queue === null) {
      setQueue(data.items);
      setInitialCount(data.items.length);
    }
  }, [data, queue]);

  const current = queue?.[0];

  useEffect(() => {
    setSelectedAssetId(current?.assetId ?? "");
  }, [current?.id]);

  const confirm = useMutation({
    mutationFn: () =>
      api.media.update(current!.id, { assetId: selectedAssetId || null, needsReview: false }),
    onSuccess: () => {
      setQueue((q) => q!.slice(1));
      queryClient.invalidateQueries({ queryKey: ["stats"] });
      queryClient.invalidateQueries({ queryKey: ["media"] });
    },
  });

  function skip() {
    setQueue((q) => q!.slice(1));
  }

  const deleteItem = useMutation({
    mutationFn: () => api.media.remove(current!.id),
    onSuccess: () => {
      setQueue((q) => q!.slice(1));
      queryClient.invalidateQueries({ queryKey: ["stats"] });
      queryClient.invalidateQueries({ queryKey: ["media"] });
      queryClient.invalidateQueries({ queryKey: ["duplicates"] });
    },
  });

  function deleteCurrent() {
    if (!current) return;
    if (
      window.confirm(
        `Permanently delete "${current.fileName}" from the archive and the NAS? This cannot be undone.`,
      )
    ) {
      deleteItem.mutate();
    }
  }

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!current || confirm.isPending) return;
      if (e.key === "Enter") {
        e.preventDefault();
        confirm.mutate();
      } else if (e.key === "ArrowRight" || e.key.toLowerCase() === "n") {
        e.preventDefault();
        skip();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, selectedAssetId, confirm.isPending]);

  function startOver() {
    setQueue(null);
    refetch();
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-semibold">Review queue</h1>
        {queue && queue.length > 0 && (
          <span className="text-sm text-slate-500">
            {initialCount - queue.length + 1} of {initialCount}
          </span>
        )}
      </div>

      {isLoading || queue === null ? (
        <p className="text-slate-500">Loading…</p>
      ) : !current ? (
        <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center dark:border-slate-700">
          <p className="mb-3 text-slate-500">
            {initialCount === 0 ? "Nothing needs review right now." : "All caught up for this session."}
          </p>
          <button
            onClick={startOver}
            disabled={isFetching}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            Check for more
          </button>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
          <div className="overflow-hidden rounded-lg border border-slate-200 bg-black dark:border-slate-800">
            {current.kind === "PHOTO" ? (
              <img
                src={api.media.originalUrl(current.id)}
                alt={current.fileName}
                className="mx-auto max-h-[70vh]"
              />
            ) : (
              <video
                src={api.media.originalUrl(current.id)}
                controls
                className="mx-auto max-h-[70vh] w-full"
              />
            )}
          </div>

          <div className="space-y-4">
            <div>
              <Link to={`/media/${current.id}`} className="break-all text-sm font-medium text-brand-600 hover:underline">
                {current.fileName}
              </Link>
              <p className="text-xs text-slate-500">{current.relPath}</p>
              <p className="mt-1 text-xs text-slate-500">
                {formatDateTime(current.capturedAt)}
                {current.locationName ? ` · ${current.locationName}` : ""}
              </p>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">Asset</label>
              <select
                value={selectedAssetId}
                onChange={(e) => setSelectedAssetId(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="">Unassigned</option>
                {assets?.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              {current.assetId && (
                <p className="mt-1 text-xs text-slate-500">
                  Auto-matched to {assets?.find((a) => a.id === current.assetId)?.name ?? "an asset"} —
                  confirm or change it.
                </p>
              )}
            </div>

            <div className="flex gap-2">
              <button
                onClick={() => confirm.mutate()}
                disabled={confirm.isPending}
                className="flex-1 rounded-md bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
              >
                Confirm <span className="opacity-70">(Enter)</span>
              </button>
              <button
                onClick={skip}
                className="flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                Skip <span className="opacity-70">(→)</span>
              </button>
            </div>
            <button
              onClick={deleteCurrent}
              disabled={deleteItem.isPending}
              className="w-full rounded-md border border-red-200 px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:hover:bg-red-950/30"
            >
              Delete from archive &amp; NAS
            </button>
            <p className="text-xs text-slate-400">Imported {formatDate(current.importedAt)}</p>
          </div>
        </div>
      )}
    </div>
  );
}
