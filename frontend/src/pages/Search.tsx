import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, apiErrorMessage } from "../api/client";
import type { AskSearchResponse } from "../api/types";
import BulkMediaActionsBar from "../components/BulkMediaActionsBar";
import MediaCard from "../components/MediaCard";
import { useAuth } from "../lib/AuthContext";
import { formatBytes, formatDate, titleCase } from "../lib/format";

/** The words around a match inside a document, with the match marked. */
function TextMatch({ text, q }: { text: string | null; q: string }) {
  if (!text) return null;
  const at = text.toLowerCase().indexOf(q.toLowerCase());
  return (
    <p className="w-full text-xs text-slate-500">
      {at < 0 ? (
        text
      ) : (
        <>
          {text.slice(0, at)}
          <mark className="rounded bg-amber-200 px-0.5 text-slate-900">{text.slice(at, at + q.length)}</mark>
          {text.slice(at + q.length)}
        </>
      )}
    </p>
  );
}

export default function Search() {
  const [params, setParams] = useSearchParams();
  const { isAdmin } = useAuth();
  const q = params.get("q") ?? "";
  const ask = params.get("ask") === "1";
  const { data: stats } = useQuery({ queryKey: ["stats"], queryFn: api.stats });
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const { data, isLoading, error } = useQuery({
    queryKey: ["search", q, ask],
    queryFn: () => (ask ? api.askSearch(q) : api.search(q)),
    enabled: q.length > 0,
    retry: false,
  });
  const interpretation = ask ? (data as AskSearchResponse | undefined)?.interpretation : undefined;

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const totalResults =
    (data?.assets.length ?? 0) + (data?.media.length ?? 0) + (data?.files.length ?? 0) + (data?.drawings.length ?? 0);

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h1 className="text-xl font-semibold">
          {ask ? "Answers for" : "Search results for"} <span className="text-brand-600">"{q}"</span>
        </h1>
        {stats?.aiEnabled && q && (
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <button
              onClick={() => setParams(ask ? { q } : { q, ask: "1" })}
              className="rounded-full border border-slate-300 px-2.5 py-1 font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              {ask ? "Plain keyword search instead" : "Ask the AI instead (understands questions and dates)"}
            </button>
            {interpretation && (
              <span className="text-slate-500">
                Searched for {interpretation.keywords.map((k) => `"${k}"`).join(", ")}
                {interpretation.from || interpretation.to
                  ? ` dated ${interpretation.from ? formatDate(interpretation.from) : "…"} – ${interpretation.to ? formatDate(interpretation.to) : "…"}`
                  : ""}
              </span>
            )}
          </div>
        )}
      </div>

      {!q ? (
        <p className="text-slate-500">Type something in the search box above.</p>
      ) : isLoading ? (
        <p className="text-slate-500">{ask ? "Asking the AI and searching…" : "Searching…"}</p>
      ) : error ? (
        <p className="text-red-600 dark:text-red-400">{apiErrorMessage(error, "Search failed.")}</p>
      ) : totalResults === 0 ? (
        <p className="text-slate-500">No matches in assets, media, files or drawings.</p>
      ) : (
        <>
          {data!.assets.length > 0 && (
            <section>
              <h2 className="mb-3 text-sm font-semibold text-slate-500">
                Assets ({data!.assets.length})
              </h2>
              <div className="glass overflow-x-auto rounded-lg">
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

          {data!.drawings.length > 0 && (
            <section>
              <h2 className="mb-3 text-sm font-semibold text-slate-500">Drawings ({data!.drawings.length})</h2>
              <ul className="glass divide-y divide-slate-100 rounded-lg text-sm dark:divide-slate-800">
                {data!.drawings.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                    {d.drawingNumber && <span className="font-mono text-xs text-slate-500">{d.drawingNumber}</span>}
                    <Link to={`/drawings/${d.id}`} className="text-brand-600 hover:underline">
                      {d.title}
                    </Link>
                    {d.revision && <span className="text-xs text-slate-500">Rev {d.revision}</span>}
                    {d.discipline && <span className="text-xs text-slate-500">· {titleCase(d.discipline)}</span>}
                    {d.assets.length > 0 && (
                      <span className="text-xs text-slate-500">· {d.assets.map((a) => a.name).join(", ")}</span>
                    )}
                    <TextMatch text={d.textMatch} q={q} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {data!.files.length > 0 && (
            <section>
              <h2 className="mb-3 text-sm font-semibold text-slate-500">
                Files ({data!.files.length})
              </h2>
              <div className="glass overflow-x-auto rounded-lg">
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
                          <TextMatch text={f.textMatch} q={q} />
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
