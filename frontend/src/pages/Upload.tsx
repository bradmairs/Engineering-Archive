import { useMutation, useQuery } from "@tanstack/react-query";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import type { Asset } from "../api/types";
import {
  enqueueUpload,
  isNetworkError,
  listQueued,
  newUploadId,
  type QueuedUpload,
  removeQueued,
  subscribe,
} from "../lib/offlineQueue";

interface QueuedFile {
  file: File;
  previewUrl: string;
}

const ASSETS_CACHE_KEY = "ea.uploadAssets";

/** The asset list, remembered on the device so the picker still works with no signal. */
function cachedAssets(): Asset[] | undefined {
  try {
    const raw = localStorage.getItem(ASSETS_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Asset[]) : undefined;
  } catch {
    return undefined;
  }
}

export default function Upload() {
  const { data: assets } = useQuery({
    queryKey: ["assets", "upload-picker"],
    queryFn: async () => {
      const list = await api.assets.list();
      try {
        localStorage.setItem(ASSETS_CACHE_KEY, JSON.stringify(list.map(({ id, name }) => ({ id, name }))));
      } catch {
        // storage full/unavailable — the picker just won't work offline
      }
      return list;
    },
    // Seed from the device's copy (so the picker works with no signal), but
    // treat it as stale so it's refreshed whenever there is a connection.
    initialData: cachedAssets,
    initialDataUpdatedAt: 0,
    retry: false,
  });
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [queue, setQueue] = useState<QueuedFile[]>([]);
  const [assetId, setAssetId] = useState("");
  const [notes, setNotes] = useState("");
  const [coords, setCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [uploadedCount, setUploadedCount] = useState(0);
  const [savedOffline, setSavedOffline] = useState(0);
  const [pending, setPending] = useState<QueuedUpload[]>([]);

  useEffect(() => {
    const refresh = () => void listQueued().then(setPending);
    refresh();
    return subscribe(refresh);
  }, []);

  function pickFiles(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    setQueue(files.map((file) => ({ file, previewUrl: URL.createObjectURL(file) })));
    setUploadedCount(0);
    setSavedOffline(0);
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
    // React Query pauses mutations while the browser reports being offline;
    // this one must run anyway — offline is exactly when it saves to the device.
    networkMode: "always",
    mutationFn: async () => {
      let count = 0;
      let offline = 0;
      let connectionLost = !navigator.onLine;
      for (const { file } of queue) {
        const item = {
          id: newUploadId(),
          assetId: assetId || undefined,
          latitude: coords?.lat,
          longitude: coords?.lon,
          notes: notes.trim() || undefined,
        };
        if (!connectionLost) {
          try {
            await api.upload(file, { ...item, clientUploadId: item.id });
            count++;
            setUploadedCount(count);
            continue;
          } catch (err) {
            if (!isNetworkError(err)) throw err;
            connectionLost = true;
          }
        }
        // No signal: keep it on the device; OfflineSync sends it later.
        await enqueueUpload({ ...item, blob: file, fileName: file.name });
        offline++;
        setSavedOffline(offline);
      }
    },
    onSuccess: () => {
      queue.forEach((q) => URL.revokeObjectURL(q.previewUrl));
      setQueue([]);
      setNotes("");
      if (fileInputRef.current) fileInputRef.current.value = "";
    },
  });

  return (
    <div className="mx-auto max-w-lg">
      <h1 className="mb-1 text-xl font-semibold">Upload from this device</h1>
      <p className="mb-4 text-sm text-slate-500">
        Capture or pick photos/videos straight from your phone or camera. They're saved to the archive under
        "Mobile Uploads" — assign an asset now, or leave it and sort them later in Review. No signal on site?
        They're kept on this device and sent when you're back online.
      </p>

      <div className="glass space-y-4 rounded-lg p-4">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">Photo or video</label>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,video/*"
            capture="environment"
            multiple
            onChange={pickFiles}
            className="w-full text-sm"
          />
        </div>

        {!!queue.length && (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {queue.map((q, i) => (
              <div key={i} className="aspect-square overflow-hidden rounded-md bg-slate-100 dark:bg-slate-800">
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
          <label className="mb-1 block text-xs font-medium text-slate-500">Asset (optional)</label>
          <select
            value={assetId}
            onChange={(e) => setAssetId(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
          >
            <option value="">Leave unassigned (sort later in Review)</option>
            {assets?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">Notes (optional)</label>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            placeholder="What you're looking at, e.g. cracked headwall on downstream side"
            className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">Location</label>
          {coords ? (
            <p className="text-sm text-green-700 dark:text-green-400">
              Using your current location ({coords.lat.toFixed(5)}, {coords.lon.toFixed(5)})
            </p>
          ) : (
            <button
              onClick={useMyLocation}
              disabled={locating}
              type="button"
              className="rounded-full border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              {locating ? "Getting location…" : "Attach my current location"}
            </button>
          )}
          {locationError && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{locationError}</p>}
        </div>

        <button
          onClick={() => uploadAll.mutate()}
          disabled={!queue.length || uploadAll.isPending}
          className="w-full rounded-full bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50 shadow-glow"
        >
          {uploadAll.isPending
            ? `Uploading… (${uploadedCount + savedOffline}/${queue.length})`
            : `Upload ${queue.length || ""} ${queue.length === 1 ? "file" : "files"}`.trim()}
        </button>

        {uploadAll.isError && (
          <p className="text-sm text-red-600 dark:text-red-400">
            Something went wrong — {(uploadAll.error as Error).message.replace(/^\d+ [^:]*: /, "")}
          </p>
        )}
        {uploadAll.isSuccess && savedOffline > 0 && (
          <p className="text-sm text-amber-700 dark:text-amber-400">
            {uploadedCount ? `${uploadedCount} uploaded. ` : ""}
            {savedOffline} saved on this device — {savedOffline === 1 ? "it" : "they"}'ll upload automatically when
            you're back in signal and the app is open.
          </p>
        )}
        {uploadAll.isSuccess && savedOffline === 0 && (
          <p className="text-sm text-green-700 dark:text-green-400">
            Uploaded. <Link to="/review" className="underline">Go review it →</Link>
          </p>
        )}

        {pending.length > 0 && (
          <div className="rounded-md border border-amber-300/70 p-2 text-xs dark:border-amber-800">
            <p className="mb-1 font-semibold text-amber-800 dark:text-amber-300">Waiting to upload ({pending.length})</p>
            <ul className="space-y-1">
              {pending.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate">
                    {p.fileName}
                    {p.lastError && <span className="block text-red-600">{p.lastError}</span>}
                  </span>
                  <button
                    onClick={() =>
                      window.confirm(`Discard "${p.fileName}" from this device without uploading?`) && removeQueued(p.id)
                    }
                    className="shrink-0 text-slate-500 hover:text-red-600"
                  >
                    discard
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
