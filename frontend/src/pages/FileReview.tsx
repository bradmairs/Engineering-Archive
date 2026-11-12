import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import BulkAiRename from "../components/BulkAiRename";
import type { FileDocument } from "../api/types";
import { formatBytes, formatDateTime } from "../lib/format";

const PREVIEW_IMAGE = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);
const PREVIEW_FRAME = new Set([".pdf", ".txt"]);

function apiMessage(err: Error): string {
  const body = err.message.replace(/^\d+ [^:]*: /, "");
  try {
    return (JSON.parse(body) as { error?: string }).error ?? body;
  } catch {
    return body;
  }
}

function splitName(fileName: string): { base: string; ext: string } {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? { base: fileName.slice(0, dot), ext: fileName.slice(dot) } : { base: fileName, ext: "" };
}

function dirOf(relPath: string): string {
  const i = relPath.lastIndexOf("/");
  return i === -1 ? "" : relPath.slice(0, i);
}

/** Folder-safe version of a display name (asset names etc.) for the quick-pick chips. */
function folderSafe(text: string): string {
  return text.replace(/[<>:"|?*\\/\u0000-\u001f]/g, "_").replace(/\.+$/, "").trim();
}

export default function FileReview() {
  const queryClient = useQueryClient();
  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ["file-review-queue"],
    queryFn: () => api.files.list({ needsReview: true, pageSize: 200 }),
  });
  const { data: assets } = useQuery({ queryKey: ["assets"], queryFn: () => api.assets.list() });
  const { data: assetTypes } = useQuery({ queryKey: ["asset-types"], queryFn: api.assetTypes.list });
  const { data: facets } = useQuery({ queryKey: ["file-facets"], queryFn: api.files.facets });
  const { data: stats } = useQuery({ queryKey: ["stats"], queryFn: () => api.stats() });

  const [queue, setQueue] = useState<FileDocument[] | null>(null);
  const [initialCount, setInitialCount] = useState(0);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (data && queue === null) {
      setQueue(data.items);
      setInitialCount(data.total);
      setIndex(0);
    }
  }, [data, queue]);

  const current = queue?.[index];

  const [baseName, setBaseName] = useState("");
  const [folder, setFolder] = useState("");
  const [category, setCategory] = useState("");
  const [assetId, setAssetId] = useState("");
  const [description, setDescription] = useState("");
  const [showNewAsset, setShowNewAsset] = useState(false);
  const [newAssetName, setNewAssetName] = useState("");
  const [newAssetTypeId, setNewAssetTypeId] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!current) return;
    setBaseName(splitName(current.fileName).base);
    setFolder(dirOf(current.relPath));
    setCategory(current.category ?? "other");
    setAssetId(current.assetId ?? "");
    setDescription(current.description ?? "");
    setShowNewAsset(false);
    setNewAssetName("");
    setNewAssetTypeId("");
    setError(null);
  }, [current?.id]);

  const ext = current ? splitName(current.fileName).ext : "";
  const currentBase = current ? splitName(current.fileName).base : "";
  const currentDir = current ? dirOf(current.relPath) : "";
  const targetPath = `${folder.trim() ? `${folder.trim().replace(/^\/+|\/+$/g, "")}/` : ""}${baseName.trim()}${ext}`;
  const moving = !!current && (baseName.trim() !== currentBase || folder.trim().replace(/^\/+|\/+$/g, "") !== currentDir);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["files"] });
    queryClient.invalidateQueries({ queryKey: ["file-facets"] });
    queryClient.invalidateQueries({ queryKey: ["stats"] });
  };

  const apply = useMutation({
    mutationFn: () =>
      api.files.organize(current!.id, {
        baseName: baseName.trim(),
        folder: folder.trim(),
        category: category.trim(),
        assetId: assetId || null,
        description: description.trim() || null,
      }),
    onSuccess: () => {
      setQueue((q) => {
        const next = q!.filter((_, i) => i !== index);
        setIndex((i) => Math.min(i, Math.max(0, next.length - 1)));
        return next;
      });
      invalidate();
    },
    onError: (err: Error) => setError(apiMessage(err)),
  });

  const createAsset = useMutation({
    mutationFn: () => api.assets.create({ name: newAssetName.trim(), assetTypeId: newAssetTypeId || null }),
    onSuccess: (asset) => {
      queryClient.invalidateQueries({ queryKey: ["assets"] });
      setAssetId(asset.id);
      setShowNewAsset(false);
      setNewAssetName("");
      setNewAssetTypeId("");
    },
    onError: (err: Error) => window.alert(err.message),
  });

  const removeFromQueue = (ids: Set<string>) =>
    setQueue((q) => {
      const next = q!.filter((f) => !ids.has(f.id));
      setIndex((i) => Math.min(i, Math.max(0, next.length - 1)));
      return next;
    });

  const suggest = useMutation({
    mutationFn: () => api.files.suggestName(current!.id),
    onSuccess: (r) => {
      setBaseName(r.suggestedName);
      setError(null);
    },
    onError: (err: Error) => setError(apiMessage(err)),
  });

  const { data: trash } = useQuery({ queryKey: ["trash"], queryFn: api.trash.list });
  const retentionDays = trash?.retentionDays ?? 30;

  const deleteFile = useMutation({
    mutationFn: () => api.files.remove(current!.id),
    onSuccess: () => {
      removeFromQueue(new Set([current!.id]));
      invalidate();
    },
    onError: (err: Error) => setError(apiMessage(err)),
  });

  function deleteCurrent() {
    if (current && window.confirm(`Move "${current.fileName}" to Trash? You can restore it from Trash for ${retentionDays} days.`)) {
      deleteFile.mutate();
    }
  }

  // Bulk: tick files in the list, then apply one folder/type/asset to all of them.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkFolder, setBulkFolder] = useState("");
  const [bulkCategory, setBulkCategory] = useState("");
  const [bulkAssetId, setBulkAssetId] = useState("");
  const [bulkMessage, setBulkMessage] = useState<string | null>(null);

  const bulk = useMutation({
    mutationFn: () =>
      api.files.bulkOrganize({
        ids: [...selected],
        ...(bulkFolder.trim() ? { folder: bulkFolder.trim() } : {}),
        ...(bulkCategory.trim() ? { category: bulkCategory.trim() } : {}),
        ...(bulkAssetId ? { assetId: bulkAssetId } : {}),
      }),
    onSuccess: ({ results }) => {
      const ok = new Set(results.filter((r) => r.ok).map((r) => r.id));
      const failed = results.filter((r) => !r.ok);
      removeFromQueue(ok);
      setSelected(new Set(failed.map((f) => f.id)));
      const names = new Map(queue!.map((f) => [f.id, f.fileName]));
      setBulkMessage(
        `${ok.size} file${ok.size === 1 ? "" : "s"} updated` +
          (failed.length ? `; ${failed.length} failed: ${failed.map((f) => `${names.get(f.id) ?? f.id} (${f.error})`).join(", ")}` : ""),
      );
      if (!failed.length) {
        setBulkFolder("");
        setBulkCategory("");
        setBulkAssetId("");
      }
      invalidate();
    },
    onError: (err: Error) => setBulkMessage(apiMessage(err)),
  });

  const toggleSelected = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const canBulk = selected.size > 0 && (bulkFolder.trim() || bulkCategory.trim() || bulkAssetId);

  function skip() {
    if (queue && queue.length > 1) setIndex((i) => (i + 1) % queue.length);
  }

  function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!current || apply.isPending || !baseName.trim() || !category.trim()) return;
    setError(null);
    apply.mutate();
  }

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.key === "Enter") {
        e.preventDefault();
        submit();
      } else if (e.key === "ArrowRight" || e.key.toLowerCase() === "n") {
        e.preventDefault();
        skip();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, baseName, folder, category, assetId, description, apply.isPending, queue]);

  const assetName = assets?.find((a) => a.id === assetId)?.name;
  const folderChips = useMemo(() => {
    const chips: string[] = [];
    const a = assetName ? folderSafe(assetName) : "";
    const c = folderSafe(category);
    if (a) chips.push(a);
    if (a && c) chips.push(`${a}/${c}`);
    if (c) chips.push(c);
    return [...new Set(chips)];
  }, [assetName, category]);

  function startOver() {
    setQueue(null);
    refetch();
  }

  const extLower = ext.toLowerCase();

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-semibold">File review</h1>
        {queue && queue.length > 0 && (
          <span className="text-sm text-slate-500">
            {queue.length} left · {initialCount - queue.length} done this session
          </span>
        )}
      </div>

      {isLoading || queue === null ? (
        <p className="text-slate-500">Loading…</p>
      ) : !current ? (
        <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center dark:border-slate-700">
          <p className="mb-3 text-slate-500">
            {initialCount === 0 ? "No files need review right now." : "All caught up for this session."}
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
        <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
          <div className="min-w-0 space-y-4">
            <div className="glass overflow-hidden rounded-lg">
              {PREVIEW_IMAGE.has(extLower) ? (
                <img src={api.files.previewUrl(current.id)} alt={current.fileName} className="mx-auto max-h-[70vh] bg-white" />
              ) : PREVIEW_FRAME.has(extLower) ? (
                <iframe key={current.id} title={current.fileName} src={api.files.previewUrl(current.id)} className="h-[70vh] w-full bg-white" />
              ) : extLower === ".dwg" || extLower === ".dxf" ? (
                <div className="flex flex-col items-center gap-2 bg-white p-4 text-sm text-slate-500">
                  <img
                    key={current.id}
                    src={api.files.thumbnailUrl(current.id)}
                    alt="Drawing preview"
                    className="max-h-[60vh]"
                    onError={(e) => ((e.target as HTMLImageElement).style.display = "none")}
                  />
                  <p className="text-xs">Preview embedded in the drawing (if it has one).</p>
                  <a href={api.files.downloadUrl(current.id)} className="text-brand-600 hover:underline">
                    Download to open in CAD
                  </a>
                </div>
              ) : (
                <div className="flex h-64 flex-col items-center justify-center gap-2 text-sm text-slate-500">
                  <span className="text-3xl">📄</span>
                  <p>No preview for {extLower || "this"} files.</p>
                  <a href={api.files.downloadUrl(current.id)} className="text-brand-600 hover:underline">
                    Download to open
                  </a>
                </div>
              )}
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Up next ({queue.length})</h2>
                <button
                  type="button"
                  onClick={() => setSelected(selected.size === queue.length ? new Set() : new Set(queue.map((f) => f.id)))}
                  className="text-xs text-brand-600 hover:underline"
                >
                  {selected.size === queue.length ? "Clear selection" : "Select all"}
                </button>
              </div>
              <ul className="glass max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-lg text-sm dark:divide-slate-800">
                {queue.map((f, i) => (
                  <li
                    key={f.id}
                    className={`flex items-center gap-2 px-3 hover:bg-slate-50 dark:hover:bg-slate-900 ${
                      i === index ? "bg-brand-50 dark:bg-brand-900/20" : ""
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={selected.has(f.id)}
                      onChange={() => toggleSelected(f.id)}
                      aria-label={`Select ${f.fileName}`}
                    />
                    <button
                      onClick={() => setIndex(i)}
                      className="flex min-w-0 flex-1 items-center justify-between gap-3 py-1.5 text-left"
                    >
                      <span className="min-w-0 truncate">{f.relPath}</span>
                      <span className="shrink-0 text-xs text-slate-400">{f.category}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            {(selected.size > 0 || bulkMessage) && (
              <div className="glass rounded-lg p-3">
                {selected.size > 0 && (
                  <>
                    <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Bulk apply to {selected.size} selected file{selected.size === 1 ? "" : "s"}
                    </h2>
                    <div className="grid gap-2 sm:grid-cols-3">
                      <input
                        list="file-folders"
                        value={bulkFolder}
                        onChange={(e) => setBulkFolder(e.target.value)}
                        placeholder="Move to folder…"
                        className="rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
                      />
                      <input
                        list="file-categories"
                        value={bulkCategory}
                        onChange={(e) => setBulkCategory(e.target.value)}
                        placeholder="Set type…"
                        className="rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
                      />
                      <select
                        value={bulkAssetId}
                        onChange={(e) => setBulkAssetId(e.target.value)}
                        className="rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
                      >
                        <option value="">Asset: leave as is</option>
                        {assets?.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setBulkMessage(null);
                        bulk.mutate();
                      }}
                      disabled={!canBulk || bulk.isPending}
                      className="mt-2 rounded-full bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50 shadow-glow"
                    >
                      {bulk.isPending ? "Applying…" : `Apply to ${selected.size} & mark reviewed`}
                    </button>
                    <p className="mt-1 text-xs text-slate-400">
                      Only the fields you fill in change. To rename several at once, use the AI suggestions below.
                    </p>
                    {stats?.aiEnabled && (
                      <BulkAiRename
                        key={[...selected].join(",")}
                        files={queue.filter((f) => selected.has(f.id))}
                        onRenamed={(updated) => setQueue((q) => q!.map((f) => (f.id === updated.id ? updated : f)))}
                      />
                    )}
                  </>
                )}
                {bulkMessage && <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">{bulkMessage}</p>}
              </div>
            )}
          </div>

          <form onSubmit={submit} className="space-y-4">
            <div>
              <Link to={`/files?q=${encodeURIComponent(current.fileName)}`} className="break-all text-sm font-medium text-brand-600 hover:underline">
                {current.fileName}
              </Link>
              <p className="break-all text-xs text-slate-500">{current.relPath}</p>
              <p className="mt-1 text-xs text-slate-500">
                {formatBytes(current.fileSize)} · modified {formatDateTime(current.modifiedAt)}
              </p>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-medium text-slate-500">Name</label>
                {stats?.aiEnabled && (
                  <button
                    type="button"
                    onClick={() => suggest.mutate()}
                    disabled={suggest.isPending}
                    className="text-xs text-violet-600 hover:underline disabled:opacity-50 dark:text-violet-400"
                  >
                    {suggest.isPending ? "Reading…" : "✨ Suggest with AI"}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  value={baseName}
                  onChange={(e) => setBaseName(e.target.value)}
                  className="min-w-0 flex-1 rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
                />
                <span className="shrink-0 text-xs text-slate-500">{ext}</span>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">Folder (on the files volume)</label>
              <input
                list="file-folders"
                value={folder}
                onChange={(e) => setFolder(e.target.value)}
                placeholder="(top level) — type a new folder to create it"
                className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
              />
              <datalist id="file-folders">
                {facets?.folders.map((f) => (
                  <option key={f} value={f} />
                ))}
              </datalist>
              <div className="mt-1 flex flex-wrap gap-1">
                {folder !== currentDir && <Chip onClick={() => setFolder(currentDir)}>↺ {currentDir || "top level"}</Chip>}
                {folder !== "" && currentDir !== "" && <Chip onClick={() => setFolder("")}>top level</Chip>}
                {folderChips
                  .filter((c) => c !== folder)
                  .map((c) => (
                    <Chip key={c} onClick={() => setFolder(c)}>
                      {c}
                    </Chip>
                  ))}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">Type</label>
              <input
                list="file-categories"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
              />
              <datalist id="file-categories">
                {facets?.categories.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
              <div className="mt-1 flex flex-wrap gap-1">
                {facets?.categories.map((c) => (
                  <Chip key={c} active={c === category} onClick={() => setCategory(c)}>
                    {c}
                  </Chip>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">Asset</label>
              <select
                value={assetId}
                onChange={(e) => setAssetId(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="">Unassigned</option>
                {assets?.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              {current.assetId && assetId === current.assetId && (
                <p className="mt-1 text-xs text-slate-500">Matched from its folder name — confirm or change it.</p>
              )}
              {!showNewAsset ? (
                <button type="button" onClick={() => setShowNewAsset(true)} className="mt-1 text-xs text-brand-600 hover:underline">
                  + New asset
                </button>
              ) : (
                <div className="mt-2 space-y-2 rounded-md border border-slate-200 p-2 dark:border-slate-800">
                  <input
                    autoFocus
                    value={newAssetName}
                    onChange={(e) => setNewAssetName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        if (newAssetName.trim()) createAsset.mutate();
                      }
                    }}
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
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => createAsset.mutate()}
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
                </div>
              )}
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">Description (optional)</label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={2}
                className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
              />
            </div>

            {moving && (
              <p className="break-all rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                Will {folder.trim().replace(/^\/+|\/+$/g, "") !== currentDir ? "move" : "rename"} on the files volume:
                <br />
                <span className="opacity-70">{current.relPath}</span>
                <br />→ <code>{targetPath}</code>
              </p>
            )}
            {error && (
              <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/30 dark:text-red-400">{error}</p>
            )}

            <div className="flex gap-2">
              <button
                type="submit"
                disabled={apply.isPending || !baseName.trim() || !category.trim()}
                className="flex-1 rounded-full bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50 shadow-glow"
              >
                {apply.isPending ? "Saving…" : moving ? "Apply & next" : "Confirm"} <span className="opacity-70">(Enter)</span>
              </button>
              <button
                type="button"
                onClick={skip}
                disabled={queue.length < 2}
                className="flex-1 rounded-full border border-slate-300 px-3 py-2 text-sm hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                Skip <span className="opacity-70">(→)</span>
              </button>
            </div>
            <button
              type="button"
              onClick={deleteCurrent}
              disabled={deleteFile.isPending}
              className="w-full rounded-md border border-red-200 px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:hover:bg-red-950/30"
            >
              Move to Trash
            </button>
            <p className="text-xs text-slate-400">
              Renaming or moving changes the real file on the files volume. Nothing is ever overwritten — a name clash
              gets a “-2” suffix.
            </p>
          </form>
        </div>
      )}
    </div>
  );
}

function Chip({ children, onClick, active }: { children: React.ReactNode; onClick: () => void; active?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-2 py-0.5 text-[11px] ${
        active
          ? "border-brand-600 bg-brand-600 text-white"
          : "border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
      }`}
    >
      {children}
    </button>
  );
}
