import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, apiErrorMessage } from "../api/client";
import type { MediaItem } from "../api/types";
import { ConnectionLost, uploadFile } from "../api/upload";
import { formatBytes } from "../lib/format";
import { randomId } from "../lib/id";
import { cacheAssets, cachedAssets } from "../lib/offlineCache";
import { addToOutbox, loadOutbox } from "../lib/outbox";
import { OutboxList } from "./OutboxStatus";

interface Picked {
  id: string;
  file: File;
  previewUrl: string;
}

/**
 * Photos and videos from this device. With no connection they're kept here
 * and upload later (see lib/outbox.ts), so this also works on site, offline.
 */
export default function MediaUpload() {
  const queryClient = useQueryClient();
  const { data: loadedAssets } = useQuery({ queryKey: ["assets"], queryFn: () => api.assets.list() });
  useEffect(() => {
    if (loadedAssets) cacheAssets(loadedAssets);
  }, [loadedAssets]);
  const assets = loadedAssets ?? cachedAssets();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [queue, setQueue] = useState<Picked[]>([]);
  const [params] = useSearchParams();
  const [assetId, setAssetId] = useState(params.get("assetId") ?? "");
  const [coords, setCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [progress, setProgress] = useState({ done: 0, total: 0, fraction: 0 });

  useEffect(() => void loadOutbox().catch(() => undefined), []);

  function pickFiles(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    queue.forEach((q) => URL.revokeObjectURL(q.previewUrl));
    setQueue(files.map((file) => ({ id: randomId(), file, previewUrl: URL.createObjectURL(file) })));
    uploadAll.reset();
  }

  function useMyLocation() {
    if (!navigator.geolocation) {
      setLocationError("Geolocation isn't available in this browser.");
      return;
    }
    setLocating(true);
    setLocationError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lon: pos.coords.longitude });
        setLocating(false);
      },
      (err) => {
        setLocationError(err.message || "Couldn't get your location.");
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  }

  const uploadAll = useMutation({
    mutationFn: async () => {
      let uploaded = 0;
      let kept = 0;
      let offline = !navigator.onLine;
      const total = queue.length;
      const show = (fraction: number) => setProgress({ done: uploaded + kept, total, fraction });
      show(0);
      for (const item of queue) {
        if (!offline) {
          try {
            await uploadFile<MediaItem>(
              item.file,
              "media",
              {
                clientId: item.id,
                assetId,
                latitude: coords?.lat,
                longitude: coords?.lon,
                takenAt: item.file.lastModified ? new Date(item.file.lastModified).toISOString() : undefined,
              },
              show,
            );
            uploaded++;
          } catch (err) {
            if (!(err instanceof ConnectionLost)) throw err;
            offline = true;
          }
        }
        if (offline) {
          await addToOutbox({
            id: item.id, // the same id, so if the upload did get through it isn't added twice
            file: item.file,
            assetId: assetId || undefined,
            assetName: assets.find((a) => a.id === assetId)?.name,
            latitude: coords?.lat,
            longitude: coords?.lon,
            addedAt: Date.now(),
          }).catch(() => {
            throw new Error("There isn't room to keep this on the device. Leave the page open and try again when you have a connection.");
          });
          kept++;
        }
        // Off the list as soon as it's safe, so trying again after a failure doesn't send it twice.
        URL.revokeObjectURL(item.previewUrl);
        setQueue((q) => q.filter((other) => other !== item));
      }
      return { uploaded, kept };
    },
    onSuccess: () => {
      if (fileInputRef.current) fileInputRef.current.value = "";
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["media"] });
      queryClient.invalidateQueries({ queryKey: ["stats"] });
    },
  });

  const busy = uploadAll.isPending;
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold">Upload from this device</h1>
      <p className="mb-4 text-sm text-slate-500">
        Take or pick photos and videos. They're saved under "Mobile Uploads": choose an asset now, or sort them later in Review. No
        signal? They wait on this device and upload when you're back in range.
      </p>

      <OutboxList />

      <div className="glass space-y-4 rounded-lg p-4">
        <div>
          <label htmlFor="media-files" className="mb-1 block text-xs font-medium text-slate-500">
            Photo or video
          </label>
          <input
            id="media-files"
            ref={fileInputRef}
            type="file"
            accept="image/*,video/*"
            multiple
            onChange={pickFiles}
            disabled={busy}
            className="w-full text-sm"
          />
        </div>

        {!!queue.length && (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {queue.map((q) => (
              <div key={q.id} className="aspect-square overflow-hidden rounded-md bg-slate-100 dark:bg-slate-800" title={`${q.file.name}, ${formatBytes(q.file.size)}`}>
                {q.file.type.startsWith("video/") ? (
                  <video src={q.previewUrl} className="h-full w-full object-cover" muted />
                ) : (
                  <img src={q.previewUrl} alt={q.file.name} className="h-full w-full object-cover" />
                )}
              </div>
            ))}
          </div>
        )}

        <div>
          <label htmlFor="media-asset" className="mb-1 block text-xs font-medium text-slate-500">
            Asset (optional)
          </label>
          <select
            id="media-asset"
            value={assetId}
            onChange={(e) => setAssetId(e.target.value)}
            disabled={busy}
            className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
          >
            <option value="">Leave unassigned (sort later in Review)</option>
            {assets.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <span className="mb-1 block text-xs font-medium text-slate-500">Location</span>
          {coords ? (
            <p className="text-sm text-green-700 dark:text-green-400">
              Using your current location ({coords.lat.toFixed(5)}, {coords.lon.toFixed(5)}){" "}
              <button type="button" onClick={() => setCoords(null)} className="text-xs text-slate-500 underline">
                Remove
              </button>
            </p>
          ) : (
            <button onClick={useMyLocation} disabled={locating} type="button" className="btn-secondary">
              {locating ? "Getting location…" : "Attach my current location"}
            </button>
          )}
          {locationError && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{locationError}</p>}
        </div>

        <button onClick={() => uploadAll.mutate()} disabled={!queue.length || busy} className="btn-primary w-full">
          {busy
            ? `Uploading ${progress.done + 1} of ${progress.total}… ${Math.round(progress.fraction * 100)}%`
            : `Upload ${queue.length || ""} ${queue.length === 1 ? "file" : "files"}`.replace(/\s+/g, " ")}
        </button>

        {uploadAll.isError && (
          <p className="text-sm text-red-600 dark:text-red-400">
            {apiErrorMessage(uploadAll.error, uploadAll.error.message.startsWith("There isn't") ? uploadAll.error.message : "The upload didn't go through.")}{" "}
            The ones still listed haven't been uploaded.
          </p>
        )}
        {uploadAll.isSuccess && !!uploadAll.data.uploaded && (
          <p className="text-sm text-green-700 dark:text-green-400">
            Uploaded. <Link to="/review" className="underline">Go review it →</Link>
          </p>
        )}
        {uploadAll.isSuccess && !!uploadAll.data.kept && (
          <p className="text-sm text-amber-700 dark:text-amber-300">
            No connection, so {uploadAll.data.kept === 1 ? "it's" : `${uploadAll.data.kept} are`} kept on this device and will upload by{" "}
            {uploadAll.data.kept === 1 ? "itself" : "themselves"}.
          </p>
        )}
      </div>
    </div>
  );
}
