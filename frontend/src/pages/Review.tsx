import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, apiErrorMessage } from "../api/client";
import type { MediaItem } from "../api/types";
import { formatDate, formatDateTime } from "../lib/format";

export default function Review() {
  const queryClient = useQueryClient();
  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ["review-queue"],
    queryFn: () => api.media.list({ needsReview: true, pageSize: 50 }),
  });
  const { data: assets } = useQuery({ queryKey: ["assets"], queryFn: () => api.assets.list() });
  const { data: assetTypes } = useQuery({ queryKey: ["asset-types"], queryFn: api.assetTypes.list });

  const [queue, setQueue] = useState<MediaItem[] | null>(null);
  const [initialCount, setInitialCount] = useState(0);
  const [selectedAssetId, setSelectedAssetId] = useState("");
  const [showNewAsset, setShowNewAsset] = useState(false);
  const [newAssetName, setNewAssetName] = useState("");
  const [newAssetTypeId, setNewAssetTypeId] = useState("");

  useEffect(() => {
    if (data && queue === null) {
      setQueue(data.items);
      setInitialCount(data.items.length);
    }
  }, [data, queue]);

  const current = queue?.[0];

  useEffect(() => {
    setSelectedAssetId(current?.assetId ?? "");
    setCustomName("");
    setShowNewAsset(false);
    setNewAssetName("");
    setNewAssetTypeId("");
  }, [current?.id]);

  const confirm = useMutation({
    mutationFn: () =>
      api.media.update(current!.id, { assetId: selectedAssetId || null, needsReview: false }),
    onError: (err: Error) => window.alert(apiErrorMessage(err, "Couldn't save that. Please try again.")),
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
    onError: (err: Error) => window.alert(apiErrorMessage(err, "Couldn't delete it. Please try again.")),
    onSuccess: () => {
      setQueue((q) => q!.slice(1));
      queryClient.invalidateQueries({ queryKey: ["stats"] });
      queryClient.invalidateQueries({ queryKey: ["media"] });
      queryClient.invalidateQueries({ queryKey: ["duplicates"] });
    },
  });

  const applyName = useMutation({
    mutationFn: () => api.media.applySuggestedName(current!.id),
    onSuccess: (updated) => {
      // Renaming doesn't advance the queue — patch the current item in
      // place so Confirm/Skip/Delete keep working on the same photo.
      setQueue((q) => q!.map((item, i) => (i === 0 ? updated : item)));
      queryClient.invalidateQueries({ queryKey: ["media"] });
    },
    onError: (err: Error) => window.alert(apiErrorMessage(err, "That didn't work. Please try again.")),
  });

  const [customName, setCustomName] = useState("");
  const renameItem = useMutation({
    mutationFn: (name: string) => api.media.rename(current!.id, name),
    onSuccess: (updated) => {
      setQueue((q) => q!.map((item, i) => (i === 0 ? updated : item)));
      queryClient.invalidateQueries({ queryKey: ["media"] });
      setCustomName("");
    },
    onError: (err: Error) => window.alert(apiErrorMessage(err, "That didn't work. Please try again.")),
  });

  const createAsset = useMutation({
    mutationFn: () =>
      api.assets.create({
        name: newAssetName.trim(),
        assetTypeId: newAssetTypeId || null,
        // Prefill from the photo you're looking at — it's usually exactly
        // why you're creating this asset in the first place.
        lat: current?.gpsLat ?? null,
        lon: current?.gpsLon ?? null,
      }),
    onSuccess: (newAsset) => {
      queryClient.invalidateQueries({ queryKey: ["assets"] });
      setSelectedAssetId(newAsset.id);
      setShowNewAsset(false);
      setNewAssetName("");
      setNewAssetTypeId("");
    },
    onError: (err: Error) => window.alert(apiErrorMessage(err, "That didn't work. Please try again.")),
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
      // Don't hijack Enter/N/R while the user is typing in one of this
      // page's own inputs (custom rename, new-asset name/type).
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.key === "Enter") {
        e.preventDefault();
        confirm.mutate();
      } else if (e.key === "ArrowRight" || e.key.toLowerCase() === "n") {
        e.preventDefault();
        skip();
      } else if (
        e.key.toLowerCase() === "r" &&
        current.aiSuggestedName &&
        current.fileName !== current.aiSuggestedName &&
        !applyName.isPending
      ) {
        e.preventDefault();
        applyName.mutate();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, selectedAssetId, confirm.isPending, applyName.isPending]);

  function startOver() {
    setQueue(null);
    refetch();
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-semibold">Media review</h1>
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
            className="rounded-full border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            Check for more
          </button>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
          <div className="overflow-hidden rounded-lg border border-slate-200 bg-black dark:border-slate-800">
            {current.kind === "PHOTO" ? (
              <img
                src={api.media.previewUrl(current.id)}
                alt={current.fileName}
                className="mx-auto max-h-[70vh]"
              />
            ) : (
              <video
                src={api.media.originalUrl(current.id)}
                poster={current.thumbnailPath ? api.media.thumbnailUrl(current.id) : undefined}
                controls
                preload="metadata"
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
              {current.aiDescription && <p className="mt-1 text-xs italic text-violet-600 dark:text-violet-400">{current.aiDescription}</p>}
            </div>

            {current.aiSuggestedName && current.fileName !== current.aiSuggestedName && (
              <button
                onClick={() => applyName.mutate()}
                disabled={applyName.isPending}
                className="w-full rounded-md border border-violet-300 px-3 py-2 text-left text-xs hover:bg-violet-50 disabled:opacity-50 dark:border-violet-800 dark:hover:bg-violet-950/30"
              >
                <span className="font-medium text-violet-700 dark:text-violet-400">
                  Rename to suggested <span className="opacity-70">(R)</span>
                </span>
                <br />
                <code className="break-all">{current.aiSuggestedName}</code>
              </button>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (customName.trim()) renameItem.mutate(customName.trim());
              }}
              className="flex items-center gap-2"
            >
              <input
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="Or type your own name…"
                className="min-w-0 flex-1 rounded-md border border-slate-300 px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              <button
                type="submit"
                disabled={renameItem.isPending || !customName.trim()}
                className="shrink-0 rounded-full border border-slate-300 px-2 py-1.5 text-xs hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                Rename
              </button>
            </form>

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

              {!showNewAsset ? (
                <button
                  onClick={() => setShowNewAsset(true)}
                  className="mt-1 text-xs text-brand-600 hover:underline"
                >
                  + New asset
                </button>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (newAssetName.trim()) createAsset.mutate();
                  }}
                  className="mt-2 space-y-2 rounded-md border border-slate-200 p-2 dark:border-slate-800"
                >
                  <input
                    autoFocus
                    value={newAssetName}
                    onChange={(e) => setNewAssetName(e.target.value)}
                    placeholder="New asset name"
                    className="w-full rounded-md border border-slate-300 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                  <select
                    value={newAssetTypeId}
                    onChange={(e) => setNewAssetTypeId(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
                  >
                    <option value="">No type</option>
                    {assetTypes?.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                  {current.gpsLat && current.gpsLon && (
                    <p className="text-[11px] text-slate-500">
                      Will use this {current.kind === "PHOTO" ? "photo" : "video"}'s location (
                      {current.gpsLat.toFixed(4)}, {current.gpsLon.toFixed(4)})
                    </p>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={createAsset.isPending || !newAssetName.trim()}
                      className="flex-1 rounded-full bg-brand-600 px-2 py-1 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-50 shadow-glow"
                    >
                      Create &amp; assign
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowNewAsset(false)}
                      className="rounded-full border border-slate-300 px-2 py-1 text-xs hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </div>

            <div className="flex gap-2">
              <button
                onClick={() => confirm.mutate()}
                disabled={confirm.isPending}
                className="flex-1 rounded-full bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50 shadow-glow"
              >
                Confirm <span className="opacity-70">(Enter)</span>
              </button>
              <button
                onClick={skip}
                className="flex-1 rounded-full border border-slate-300 px-3 py-2 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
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
