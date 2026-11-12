import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import DefectsPanel from "../components/DefectsPanel";
import { api } from "../api/client";
import { useAuth } from "../lib/AuthContext";
import { formatBytes, formatDateTime } from "../lib/format";

export default function MediaDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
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

  const analyze = useMutation({
    mutationFn: () => api.media.analyze(id!),
    onSuccess: (updated) => queryClient.setQueryData(["media", id], updated),
    onError: (err: Error) => window.alert(err.message),
  });

  const applySuggestedName = useMutation({
    mutationFn: () => api.media.applySuggestedName(id!),
    onSuccess: (updated) => {
      queryClient.setQueryData(["media", id], updated);
      queryClient.invalidateQueries({ queryKey: ["media"] });
    },
    onError: (err: Error) => window.alert(err.message),
  });

  const [notesDraft, setNotesDraft] = useState<string | null>(null);
  const [customName, setCustomName] = useState("");
  const rename = useMutation({
    mutationFn: (name: string) => api.media.rename(id!, name),
    onSuccess: (updated) => {
      queryClient.setQueryData(["media", id], updated);
      queryClient.invalidateQueries({ queryKey: ["media"] });
      setCustomName("");
    },
    onError: (err: Error) => window.alert(err.message),
  });

  if (isLoading || !item) return <p className="text-slate-500">Loading…</p>;

  const tagNames = item.tags.map((t) => t.tag.name);
  const extIndex = item.fileName.lastIndexOf(".");
  const currentExt = extIndex > -1 ? item.fileName.slice(extIndex) : "";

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
            <video
              src={api.media.originalUrl(item.id)}
              poster={item.thumbnailPath ? api.media.thumbnailUrl(item.id) : undefined}
              controls
              preload="metadata"
              className="mx-auto max-h-[75vh] w-full"
            />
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
            <label className="mb-1 block text-xs font-medium text-slate-500">Field notes</label>
            {isAdmin ? (
              <>
                <textarea
                  value={notesDraft ?? item.notes ?? ""}
                  onChange={(e) => setNotesDraft(e.target.value)}
                  rows={2}
                  placeholder="What was observed on site…"
                  className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
                />
                {notesDraft !== null && notesDraft !== (item.notes ?? "") && (
                  <button
                    onClick={() => update.mutate({ notes: notesDraft.trim() || null }, { onSuccess: () => setNotesDraft(null) })}
                    disabled={update.isPending}
                    className="mt-1 text-xs text-brand-600 hover:underline"
                  >
                    Save notes
                  </button>
                )}
              </>
            ) : (
              <p className="text-sm">{item.notes || <span className="text-slate-400">None</span>}</p>
            )}
          </div>

          {item.kind === "PHOTO" && <DefectsPanel mediaItemId={item.id} />}

          {item.kind === "PHOTO" && item.assetId && (
            <Link to={`/compare?a=${item.id}`} className="btn-secondary w-full">
              Compare with another photo of this asset
            </Link>
          )}

          <div className="rounded-lg border border-violet-200 bg-violet-50 p-3 text-sm dark:border-violet-900 dark:bg-violet-950/30">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-violet-700 dark:text-violet-400">
                AI analysis
              </span>
              {isAdmin && (
                <button
                  onClick={() => analyze.mutate()}
                  disabled={analyze.isPending}
                  className="text-xs text-brand-600 hover:underline disabled:opacity-50"
                >
                  {item.aiAnalyzedAt ? "Re-analyze" : "Analyze with AI"}
                </button>
              )}
            </div>

            {analyze.isPending ? (
              <p className="text-slate-500">Analyzing…</p>
            ) : item.aiDescription ? (
              <div className="space-y-2">
                <p>{item.aiDescription}</p>

                {isAdmin && (
                  <div>
                    <div className="mb-1 text-xs text-slate-500">Suggested filename</div>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 truncate rounded bg-white px-1.5 py-0.5 text-xs dark:bg-slate-900">
                        {item.aiSuggestedName}
                      </code>
                      <button
                        onClick={() => applySuggestedName.mutate()}
                        disabled={applySuggestedName.isPending || item.fileName === item.aiSuggestedName}
                        className="shrink-0 rounded-md border border-violet-300 px-2 py-1 text-xs hover:bg-violet-100 disabled:opacity-50 dark:border-violet-800 dark:hover:bg-violet-900/40"
                      >
                        {item.fileName === item.aiSuggestedName ? "Applied" : "Rename file to this"}
                      </button>
                    </div>
                  </div>
                )}

                {isAdmin && item.aiSuggestedAsset && !item.assetId && (
                  <div>
                    <div className="mb-1 text-xs text-slate-500">Suggested asset (based on content)</div>
                    <div className="flex items-center gap-2">
                      <span className="flex-1 truncate">{item.aiSuggestedAsset.name}</span>
                      <button
                        onClick={() => update.mutate({ assetId: item.aiSuggestedAsset!.id, needsReview: false })}
                        className="shrink-0 rounded-md border border-violet-300 px-2 py-1 text-xs hover:bg-violet-100 dark:border-violet-800 dark:hover:bg-violet-900/40"
                      >
                        Use this asset
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : item.aiAnalyzedAt ? (
              <p className="text-slate-500">No description could be generated for this {item.kind === "PHOTO" ? "photo" : "video"}.</p>
            ) : (
              <p className="text-slate-500">Not analyzed yet.</p>
            )}
          </div>

          {isAdmin && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">Rename file</label>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (customName.trim()) rename.mutate(customName.trim());
                }}
                className="flex items-center gap-2"
              >
                <input
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder={item.fileName.slice(0, extIndex > -1 ? extIndex : undefined)}
                  className="min-w-0 flex-1 rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
                />
                <span className="shrink-0 text-xs text-slate-500">{currentExt}</span>
                <button
                  type="submit"
                  disabled={rename.isPending || !customName.trim()}
                  className="shrink-0 rounded-full border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  Rename
                </button>
              </form>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Asset</label>
            <select
              value={item.assetId ?? ""}
              disabled={!isAdmin}
              onChange={(e) => update.mutate({ assetId: e.target.value || null, needsReview: false })}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900"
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

          {isAdmin && item.needsReview && (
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
                  {isAdmin && (
                    <button
                      onClick={() => update.mutate({ tagNames: tagNames.filter((t) => t !== name) })}
                      className="text-slate-500 hover:text-red-600"
                    >
                      ×
                    </button>
                  )}
                </span>
              ))}
            </div>
            {isAdmin && (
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
            )}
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
