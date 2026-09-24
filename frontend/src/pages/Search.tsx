import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import BulkMediaActionsBar from "../components/BulkMediaActionsBar";
import MediaCard from "../components/MediaCard";
import { useAuth } from "../lib/AuthContext";
import { formatBytes, formatDate } from "../lib/format";

export default function Search() {
  const [params] = useSearchParams();
  const { isAdmin } = useAuth();
  const q = params.get("q") ?? "";
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const { data, isLoading } = useQuery({
    queryKey: ["search", q],
    queryFn: () => api.search(q),
    enabled: q.length > 0,
  });

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const totalResults = (data?.assets.length ?? 0) + (data?.media.length ?? 0) + (data?.files.length ?? 0);

  return (
    <div className="space-y-8">
      <h1 className="text-xl font-semibold">
        Search results for <span className="text-brand-600">"{q}"</span>
      </h1>

      {!q ? (
        <p className="text-slate-500">Type something in the search box above.</p>
      ) : isLoading ? (
        <p className="text-slate-500">Searching…</p>
      ) : totalResults === 0 ? (
        <p className="text-slate-500">No matches in assets, media, or files.</p>
      ) : (
        <>
          {data!.assets.length > 0 && (
            <section>
              <h2 className="mb-3 text-sm font-semibold text-slate-500">
                Assets ({data!.assets.length})
              </h2>
              <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                <table className="w-full min-w-[480px] text-sm">
                  <tbody>
                    {data!.assets.map((a) => (
                      <tr key={a.id} className="border-t border-slate-100 first:border-t-0 dark:border-slate-800">
                        <td className="px-3 py-2">
                          <Link to={`/assets/${a.id}`} className="text-brand-600 hover:underline">
                            {a.name}
                          </Link>
                          {a.assetType && (
                            <span className="ml-2 text-xs text-slate-500">{a.assetType.label}</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-xs text-slate-500">{a.description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {data!.media.length > 0 && (
            <section>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-500">Media ({data!.media.length})</h2>
                {isAdmin && (
                  <button
                    onClick={() => {
                      setSelectMode((v) => !v);
                      setSelected(new Set());
                    }}
                    className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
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
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                {data!.media.map((item) => (
                  <MediaCard
                    key={item.id}
                    item={item}
                    selectable={selectMode}
                    selected={selected.has(item.id)}
                    onToggleSelect={toggleSelect}
                  />
                ))}
              </div>
            </section>
          )}

          {data!.files.length > 0 && (
            <section>
              <h2 className="mb-3 text-sm font-semibold text-slate-500">
                Files ({data!.files.length})
              </h2>
              <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                <table className="w-full min-w-[560px] text-sm">
                  <thead className="bg-slate-100 text-left text-slate-500 dark:bg-slate-900">
                    <tr>
                      <th className="px-3 py-2">Name</th>
                      <th className="px-3 py-2">Category</th>
                      <th className="px-3 py-2">Size</th>
                      <th className="px-3 py-2">Modified</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data!.files.map((f) => (
                      <tr key={f.id} className="border-t border-slate-100 dark:border-slate-800">
                        <td className="px-3 py-2">
                          <a href={api.files.downloadUrl(f.id)} className="text-brand-600 hover:underline">
                            {f.fileName}
                          </a>
                          {f.asset && <span className="ml-2 text-xs text-slate-500">{f.asset.name}</span>}
                        </td>
                        <td className="px-3 py-2">{f.category}</td>
                        <td className="px-3 py-2">{formatBytes(f.fileSize)}</td>
                        <td className="px-3 py-2">{formatDate(f.modifiedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
