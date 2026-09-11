import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import MediaCard from "../components/MediaCard";

export default function Gallery() {
  const [params, setParams] = useSearchParams();

  const assetId = params.get("assetId") ?? undefined;
  const assetTypeId = params.get("assetTypeId") ?? undefined;
  const kind = params.get("kind") ?? undefined;
  const unassigned = params.get("unassigned") === "true";
  const needsReview = params.get("needsReview") === "true";
  const q = params.get("q") ?? undefined;
  const page = Number(params.get("page") ?? 1);

  const { data: assetTypes } = useQuery({ queryKey: ["asset-types"], queryFn: api.assetTypes.list });
  const { data, isLoading } = useQuery({
    queryKey: ["media", { assetId, assetTypeId, kind, unassigned, needsReview, q, page }],
    queryFn: () =>
      api.media.list({ assetId, assetTypeId, kind, unassigned, needsReview, q, page, pageSize: 48 }),
  });

  function updateParam(key: string, value: string | undefined) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete("page");
    setParams(next);
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="flex gap-6">
      <aside className="w-56 shrink-0 space-y-4">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">Search filename</label>
          <input
            defaultValue={q ?? ""}
            onKeyDown={(e) => {
              if (e.key === "Enter") updateParam("q", (e.target as HTMLInputElement).value || undefined);
            }}
            placeholder="e.g. IMG_0012"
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
            checked={needsReview}
            onChange={(e) => updateParam("needsReview", e.target.checked ? "true" : undefined)}
          />
          Needs review
        </label>
      </aside>

      <div className="flex-1">
        {isLoading ? (
          <p className="text-slate-500">Loading…</p>
        ) : !data?.items.length ? (
          <p className="text-slate-500">No media found for these filters.</p>
        ) : (
          <>
            <div className="mb-3 text-sm text-slate-500">{data.total} items</div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
              {data.items.map((item) => (
                <MediaCard key={item.id} item={item} />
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
