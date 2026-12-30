import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import BulkMediaActionsBar from "../components/BulkMediaActionsBar";
import MediaCard from "../components/MediaCard";
import { useAuth } from "../lib/AuthContext";

export default function Gallery() {
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const assetId = params.get("assetId") ?? undefined;
  const assetTypeId = params.get("assetTypeId") ?? undefined;
  const kind = params.get("kind") ?? undefined;
  const unassigned = params.get("unassigned") === "true";
  // undefined, not false, when unticked: "false" asks the server for reviewed items only, which hid everything new.
  const needsReview = params.get("needsReview") === "true" || undefined;
  const q = params.get("q") ?? undefined;
  const page = Number(params.get("page") ?? 1);

  const { data: assetTypes } = useQuery({ queryKey: ["asset-types"], queryFn: api.assetTypes.list });
  const { data: savedSearches } = useQuery({
    queryKey: ["saved-searches", "media"],
    queryFn: () => api.savedSearches.list("media"),
  });
  const { data, isLoading } = useQuery({
    queryKey: ["media", { assetId, assetTypeId, kind, unassigned, needsReview, q, page }],
    queryFn: () =>
      api.media.list({ assetId, assetTypeId, kind, unassigned, needsReview, q, page, pageSize: 48 }),
  });

  const saveSearch = useMutation({
    mutationFn: (name: string) =>
      api.savedSearches.create(name, "media", { assetId, assetTypeId, kind, unassigned, needsReview, q }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["saved-searches", "media"] }),
  });

  const removeSavedSearch = useMutation({
    mutationFn: (id: string) => api.savedSearches.remove(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["saved-searches", "media"] }),
  });

  function updateParam(key: string, value: string | undefined) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    // Changing a filter starts again from page 1; changing the page itself must not.
    if (key !== "page") next.delete("page");
    setParams(next);
  }

  function applySavedSearch(paramsJson: string) {
    const parsed = JSON.parse(paramsJson) as Record<string, string | boolean | undefined>;
    const next = new URLSearchParams();
    for (const [key, value] of Object.entries(parsed)) {
      if (value !== undefined && value !== false && value !== "") next.set(key, String(value));
    }
    setParams(next);
  }

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="flex flex-col gap-6 md:flex-row">
      <aside className="w-full space-y-4 md:w-56 md:shrink-0">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">Search names, tags, places</label>
          <input
            defaultValue={q ?? ""}
            onKeyDown={(e) => {
              if (e.key === "Enter") updateParam("q", (e.target as HTMLInputElement).value || undefined);
            }}
            placeholder="e.g. valve hillcrest"
            className="w-full rounded-md border border-slate-300 px-2 py-1 text-sm dark:border-slate-700 dark:bg-slate-900"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">Type</label>
          <select
            value={kind ?? ""}
            onChange={(e) => updateParam("kind", e.target.value || undefined)}
            className="w-full rounded-md border border-slate-300 px-2 py-1 text-sm dark:border-slate-700 dark:bg-slate-900"
          >
            <option value="">All</option>
            <option value="PHOTO">Photos</option>
            <option value="VIDEO">Videos</option>
          </select>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">Asset type</label>
          <select
            value={assetTypeId ?? ""}
            onChange={(e) => updateParam("assetTypeId", e.target.value || undefined)}
            className="w-full rounded-md border border-slate-300 px-2 py-1 text-sm dark:border-slate-700 dark:bg-slate-900"
          >
            <option value="">All</option>
            {assetTypes?.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={unassigned}
            onChange={(e) => updateParam("unassigned", e.target.checked ? "true" : undefined)}
          />
          Unassigned only
        </label>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={!!needsReview}
            onChange={(e) => updateParam("needsReview", e.target.checked ? "true" : undefined)}
          />
          Needs review
        </label>

        <a
          href={api.media.exportCsvUrl({ assetId, assetTypeId, kind, unassigned, needsReview, q })}
          className="block text-xs text-brand-600 hover:underline"
        >
          Export CSV (current filters)
        </a>

        <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
          <div className="mb-1 flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Saved searches</span>
            {isAdmin && (
              <button
                onClick={() => {
                  const name = window.prompt("Name this search");
                  if (name?.trim()) saveSearch.mutate(name.trim());
                }}
                className="text-xs text-brand-600 hover:underline"
              >
                + Save current
              </button>
            )}
          </div>
          <ul className="space-y-1">
            {savedSearches?.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-1 text-xs">
                <button onClick={() => applySavedSearch(s.params)} className="truncate text-left hover:underline">
                  {s.name}
                </button>
                {isAdmin && (
                  <button
                    onClick={() => removeSavedSearch.mutate(s.id)}
                    className="shrink-0 text-slate-400 hover:text-red-600"
                    title="Remove"
                  >
                    ×
                  </button>
                )}
              </li>
            ))}
            {!savedSearches?.length && <li className="text-xs text-slate-400">None yet.</li>}
          </ul>
        </div>
      </aside>

      <div className="flex-1">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-sm text-slate-500">{data ? `${data.total} items` : ""}</span>
          {isAdmin && (
            <button
              onClick={() => {
                setSelectMode((v) => !v);
                setSelected(new Set());
              }}
              className="rounded-full border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              {selectMode ? "Cancel select" : "Select"}
            </button>
          )}
        </div>

        {isAdmin && selectMode && (
          <BulkMediaActionsBar
            selectedIds={[...selected]}
            onClear={() => {
              setSelected(new Set());
              setSelectMode(false);
            }}
          />
        )}

        {isLoading ? (
          <p className="text-slate-500">Loading…</p>
        ) : !data?.items.length ? (
          <p className="text-slate-500">No media found for these filters.</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
              {data.items.map((item) => (
                <MediaCard
                  key={item.id}
                  item={item}
                  selectable={selectMode}
                  selected={selected.has(item.id)}
                  onToggleSelect={toggleSelect}
                />
              ))}
            </div>
            {totalPages > 1 && (
              <div className="mt-4 flex items-center justify-center gap-2 text-sm">
                <button
                  disabled={page <= 1}
                  onClick={() => updateParam("page", String(page - 1))}
                  className="rounded-md border border-slate-300 px-2 py-1 disabled:opacity-40 dark:border-slate-700"
                >
                  Prev
                </button>
                <span>
                  Page {page} of {totalPages}
                </span>
                <button
                  disabled={page >= totalPages}
                  onClick={() => updateParam("page", String(page + 1))}
                  className="rounded-md border border-slate-300 px-2 py-1 disabled:opacity-40 dark:border-slate-700"
                >
                  Next
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
