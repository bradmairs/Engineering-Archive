import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import { formatBytes, formatDateTime } from "../lib/format";

export default function MediaDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [tagInput, setTagInput] = useState("");

  const { data: item, isLoading } = useQuery({
    queryKey: ["media", id],
    queryFn: () => api.media.get(id!),
    enabled: !!id,
  });
  const { data: assets } = useQuery({ queryKey: ["assets"], queryFn: () => api.assets.list() });

  const update = useMutation({
    mutationFn: (data: Parameters<typeof api.media.update>[1]) => api.media.update(id!, data),
    onSuccess: (updated) => {
      queryClient.setQueryData(["media", id], updated);
      queryClient.invalidateQueries({ queryKey: ["media"] });
      queryClient.invalidateQueries({ queryKey: ["stats"] });
    },
  });

  if (isLoading || !item) return <p className="text-slate-500">Loading…</p>;

  const tagNames = item.tags.map((t) => t.tag.name);

  return (
    <div>
      <button onClick={() => navigate(-1)} className="mb-4 text-sm text-brand-600 hover:underline">
        ← Back
      </button>

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-black dark:border-slate-800">
          {item.kind === "PHOTO" ? (
            <img src={api.media.originalUrl(item.id)} alt={item.fileName} className="mx-auto max-h-[75vh]" />
          ) : (
            <video src={api.media.originalUrl(item.id)} controls className="mx-auto max-h-[75vh] w-full" />
          )}
        </div>

        <div className="space-y-5">
          <div>
            <h1 className="break-all text-lg font-semibold">{item.fileName}</h1>
            <p className="text-xs text-slate-500">{item.relPath}</p>
          </div>

          <div className="space-y-1 text-sm">
            <Row label="Captured" value={formatDateTime(item.capturedAt)} />
            <Row label="Size" value={formatBytes(item.fileSize)} />
            {item.width && item.height && <Row label="Dimensions" value={`${item.width} × ${item.height}`} />}
            {item.durationSec && <Row label="Duration" value={`${item.durationSec.toFixed(1)}s`} />}
            {item.cameraModel && <Row label="Camera" value={`${item.cameraMake ?? ""} ${item.cameraModel}`.trim()} />}
            {item.gpsLat && item.gpsLon && (
              <Row
                label="GPS"
                value={
                  <a
                    className="text-brand-600 hover:underline"
                    target="_blank"
                    rel="noreferrer"
                    href={`https://www.openstreetmap.org/?mlat=${item.gpsLat}&mlon=${item.gpsLon}#map=17/${item.gpsLat}/${item.gpsLon}`}
                  >
                    {item.gpsLat.toFixed(5)}, {item.gpsLon.toFixed(5)}
                  </a>
                }
              />
            )}
            {item.address && <Row label="Location" value={item.address} />}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Asset</label>
            <select
              value={item.assetId ?? ""}
              onChange={(e) => update.mutate({ assetId: e.target.value || null, needsReview: false })}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
            >
              <option value="">Unassigned</option>
              {assets?.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            {item.assetId && (
              <Link to={`/assets/${item.assetId}`} className="mt-1 inline-block text-xs text-brand-600 hover:underline">
                View asset →
              </Link>
            )}
          </div>

          {item.needsReview && (
            <button
              onClick={() => update.mutate({ needsReview: false })}
              className="rounded-md bg-amber-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-amber-600"
            >
              Mark reviewed
            </button>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Tags</label>
            <div className="mb-2 flex flex-wrap gap-1">
              {tagNames.map((name) => (
                <span
                  key={name}
                  className="flex items-center gap-1 rounded-full bg-slate-200 px-2 py-0.5 text-xs dark:bg-slate-800"
                >
                  {name}
                  <button
                    onClick={() => update.mutate({ tagNames: tagNames.filter((t) => t !== name) })}
                    className="text-slate-500 hover:text-red-600"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
            <input
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && tagInput.trim()) {
                  update.mutate({ tagNames: [...tagNames, tagInput.trim()] });
                  setTagInput("");
                }
              }}
              placeholder="Add a tag and press Enter"
              className="w-full rounded-md border border-slate-300 px-2 py-1 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
          </div>

          <a
            href={api.media.originalUrl(item.id)}
            download={item.fileName}
            className="inline-block text-sm text-brand-600 hover:underline"
          >
            Download original
          </a>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-slate-500">{label}</span>
      <span className="text-right">{value}</span>
    </div>
  );
}
