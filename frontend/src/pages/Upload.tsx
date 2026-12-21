import { useMutation, useQuery } from "@tanstack/react-query";
import { type ChangeEvent, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, apiErrorMessage } from "../api/client";
import FileUploadForm from "../components/FileUploadForm";

interface QueuedFile {
  file: File;
  previewUrl: string;
}

export default function Upload() {
  const [params, setParams] = useSearchParams();
  const mode = params.get("type") === "files" ? "files" : "media";

  return (
    <div className="mx-auto max-w-lg">
      <div role="tablist" className="glass mb-4 inline-flex rounded-full p-0.5 text-sm">
        {(
          [
            ["media", "Photos & videos"],
            ["files", "Files"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            role="tab"
            aria-selected={mode === value}
            onClick={() => setParams(value === "files" ? { type: "files" } : {})}
            className={`rounded-full px-4 py-1.5 font-medium transition ${
              mode === value ? "bg-brand-600 text-white" : "text-slate-600 dark:text-slate-300"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {mode === "files" ? (
        <>
          <h1 className="mb-1 text-xl font-semibold">Upload files</h1>
          <p className="mb-4 text-sm text-slate-500">
            Add drawings, reports, spreadsheets and other documents straight to the files volume — no need to copy them
            onto the NAS and wait for a scan.
          </p>
          <FileUploadForm />
        </>
      ) : (
        <MediaUpload />
      )}
    </div>
  );
}

function MediaUpload() {
  const { data: assets } = useQuery({ queryKey: ["assets"], queryFn: () => api.assets.list() });
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [queue, setQueue] = useState<QueuedFile[]>([]);
  const [assetId, setAssetId] = useState("");
  const [coords, setCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [uploadedCount, setUploadedCount] = useState(0);
  const [total, setTotal] = useState(0);

  function pickFiles(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    setQueue(files.map((file) => ({ file, previewUrl: URL.createObjectURL(file) })));
    setUploadedCount(0);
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
      let count = 0;
      setUploadedCount(0);
      setTotal(queue.length);
      for (const item of queue) {
        await api.upload(item.file, {
          assetId: assetId || undefined,
          latitude: coords?.lat,
          longitude: coords?.lon,
        });
        count++;
        setUploadedCount(count);
        // Off the list as soon as it's in, so trying again after a failure doesn't upload it twice.
        URL.revokeObjectURL(item.previewUrl);
        setQueue((q) => q.filter((other) => other !== item));
      }
    },
    onSuccess: () => {
      if (fileInputRef.current) fileInputRef.current.value = "";
    },
  });

  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold">Upload from this device</h1>
      <p className="mb-4 text-sm text-slate-500">
        Capture or pick photos/videos straight from your phone or camera. They're saved to the archive under
        "Mobile Uploads" — assign an asset now, or leave it and sort them later in Review.
      </p>

      <div className="glass space-y-4 rounded-lg p-4">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">Photo or video</label>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,video/*"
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
            ? `Uploading… (${uploadedCount}/${total})`
            : `Upload ${queue.length || ""} ${queue.length === 1 ? "file" : "files"}`.trim()}
        </button>

        {uploadAll.isError && (
          <p className="text-sm text-red-600 dark:text-red-400">{apiErrorMessage(uploadAll.error, "The upload didn't go through.")}{" "}
            {uploadedCount > 0 && `${uploadedCount} of ${total} uploaded; the ones still listed haven't been. `}
            Try again to send the rest.</p>
        )}
        {uploadAll.isSuccess && (
          <p className="text-sm text-green-700 dark:text-green-400">
            Uploaded. <Link to="/review" className="underline">Go review it →</Link>
          </p>
        )}
      </div>
    </div>
  );
}
