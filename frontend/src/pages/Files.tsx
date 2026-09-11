import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { formatBytes, formatDate } from "../lib/format";

export default function Files() {
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();

  const category = params.get("category") ?? undefined;
  const unassigned = params.get("unassigned") === "true";
  const q = params.get("q") ?? undefined;
  const page = Number(params.get("page") ?? 1);

  const { data: assets } = useQuery({ queryKey: ["assets"], queryFn: () => api.assets.list() });
  const { data, isLoading } = useQuery({
    queryKey: ["files", { category, unassigned, q, page }],
    queryFn: () => api.files.list({ category, unassigned, q, page, pageSize: 50 }),
  });

  const assignAsset = useMutation({
    mutationFn: ({ id, assetId }: { id: string; assetId: string | null }) => api.files.update(id, { assetId }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["files"] }),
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
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">Files</h1>
        <input
          defaultValue={q ?? ""}
          onKeyDown={(e) => {
            if (e.key === "Enter") updateParam("q", (e.target as HTMLInputElement).value || undefined);
          }}
          placeholder="Search filename…"
          className="rounded-md border border-slate-300 px-2 py-1 text-sm dark:border-slate-700 dark:bg-slate-900"
        />
        <select
          value={category ?? ""}
          onChange={(e) => updateParam("category", e.target.value || undefined)}
          className="rounded-md border border-slate-300 px-2 py-1 text-sm dark:border-slate-700 dark:bg-slate-900"
        >
          <option value="">All categories</option>
          <option value="drawing">Drawing</option>
          <option value="document">Document</option>
          <option value="spreadsheet">Spreadsheet</option>
          <option value="other">Other</option>
        </select>
        <label className="flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            checked={unassigned}
            onChange={(e) => updateParam("unassigned", e.target.checked ? "true" : undefined)}
          />
          Unassigned only
        </label>
      </div>

      {isLoading ? (
        <p className="text-slate-500">Loading…</p>
      ) : !data?.items.length ? (
        <p className="text-slate-500">No files found.</p>
      ) : (
        <>
          <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
            <table className="w-full text-sm">
              <thead className="bg-slate-100 text-left text-slate-500 dark:bg-slate-900">
                <tr>
                  <th className="px-3 py-2">Name</th>
                  <th className="px-3 py-2">Category</th>
                  <th className="px-3 py-2">Size</th>
                  <th className="px-3 py-2">Modified</th>
                  <th className="px-3 py-2">Asset</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((f) => (
                  <tr key={f.id} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="px-3 py-2">
                      <a href={api.files.downloadUrl(f.id)} className="text-brand-600 hover:underline">
                        {f.fileName}
                      </a>
                      <div className="text-[11px] text-slate-400">{f.relPath}</div>
                    </td>
                    <td className="px-3 py-2">{f.category}</td>
                    <td className="px-3 py-2">{formatBytes(f.fileSize)}</td>
                    <td className="px-3 py-2">{formatDate(f.modifiedAt)}</td>
                    <td className="px-3 py-2">
                      <select
                        value={f.assetId ?? ""}
                        onChange={(e) => assignAsset.mutate({ id: f.id, assetId: e.target.value || null })}
                        className="rounded-md border border-slate-300 px-1.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
                      >
                        <option value="">Unassigned</option>
                        {assets?.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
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
  );
}
