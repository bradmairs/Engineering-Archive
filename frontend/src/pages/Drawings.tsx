import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../lib/AuthContext";
import { formatDate, titleCase } from "../lib/format";

const SELECT = "rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900";

export default function Drawings() {
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const filters = {
    q: params.get("q") ?? undefined,
    assetTypeId: params.get("assetTypeId") ?? undefined,
    assetId: params.get("assetId") ?? undefined,
    discipline: params.get("discipline") ?? undefined,
    status: params.get("status") ?? undefined,
  };
  const [search, setSearch] = useState(filters.q ?? "");

  const { data: drawings, isLoading } = useQuery({ queryKey: ["drawings", filters], queryFn: () => api.drawings.list(filters) });
  const { data: facets } = useQuery({ queryKey: ["drawing-facets"], queryFn: api.drawings.facets });
  const { data: assetTypes } = useQuery({ queryKey: ["asset-types"], queryFn: api.assetTypes.list });
  const { data: assets } = useQuery({ queryKey: ["assets"], queryFn: () => api.assets.list() });

  const importFiles = useMutation({
    mutationFn: api.drawings.importFiles,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["drawings"] });
      queryClient.invalidateQueries({ queryKey: ["drawing-facets"] });
    },
  });

  function setParam(key: string, value: string | undefined) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  }

  const filtered = Object.entries(filters).some(([, v]) => v);
  const filteredAsset = filters.assetId ? assets?.find((a) => a.id === filters.assetId) : undefined;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Drawings</h1>
          <p className="text-sm text-slate-500">
            Engineering drawings, linked to the asset types and assets they apply to.
          </p>
        </div>
        {isAdmin && (
          <Link
            to="/drawings/new"
            className="rounded-full bg-brand-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-brand-700 shadow-glow"
          >
            Add drawing
          </Link>
        )}
      </div>

      {isAdmin && !!facets?.unlinkedFiles && (
        <div className="glass flex flex-wrap items-center justify-between gap-2 rounded-lg p-3 text-sm">
          <span>
            {facets.unlinkedFiles} file{facets.unlinkedFiles === 1 ? " is" : "s are"} typed "drawing" in Files but{" "}
            {facets.unlinkedFiles === 1 ? "isn't a drawing" : "aren't drawings"} yet. Importing keeps each file where it
            is and carries over its asset.
          </span>
          <button
            onClick={() => importFiles.mutate()}
            disabled={importFiles.isPending}
            className="rounded-full border border-slate-300 px-3 py-1.5 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            {importFiles.isPending ? "Importing…" : `Import ${facets.unlinkedFiles}`}
          </button>
        </div>
      )}
      {importFiles.data && <p className="text-sm text-green-700 dark:text-green-400">Imported {importFiles.data.created}.</p>}

      <div className="flex flex-wrap items-center gap-2">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setParam("q", search.trim() || undefined);
          }}
        >
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search number, title, description…"
            className={`${SELECT} w-64`}
          />
        </form>
        <select value={filters.assetTypeId ?? ""} onChange={(e) => setParam("assetTypeId", e.target.value || undefined)} className={SELECT}>
          <option value="">All asset types</option>
          {assetTypes?.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
        <select value={filters.discipline ?? ""} onChange={(e) => setParam("discipline", e.target.value || undefined)} className={SELECT}>
          <option value="">All disciplines</option>
          {facets?.disciplines.map((d) => (
            <option key={d} value={d}>
              {titleCase(d)}
            </option>
          ))}
        </select>
        <select value={filters.status ?? ""} onChange={(e) => setParam("status", e.target.value || undefined)} className={SELECT}>
          <option value="">Any status</option>
          {facets?.statuses.map((s) => (
            <option key={s} value={s}>
              {titleCase(s)}
            </option>
          ))}
        </select>
        {filteredAsset && (
          <span className="rounded-full bg-slate-200 px-2 py-1 text-xs dark:bg-slate-800">Asset: {filteredAsset.name}</span>
        )}
        {filtered && (
          <button
            onClick={() => {
              setSearch("");
              setParams({});
            }}
            className="text-xs text-brand-600 hover:underline"
          >
            Clear filters
          </button>
        )}
      </div>

      {isLoading ? (
        <p className="text-slate-500">Loading…</p>
      ) : !drawings?.length ? (
        <p className="text-slate-500">
          {filtered ? "No drawings match." : "No drawings yet."}
          {!filtered && isAdmin && " Add one, or import drawing files already in the archive."}
        </p>
      ) : (
        <div className="glass overflow-x-auto rounded-lg">
          <table className="w-full min-w-[800px] text-sm">
            <thead className="bg-slate-100 text-left text-slate-500 dark:bg-slate-900">
              <tr>
                <th className="px-3 py-2">Number</th>
                <th className="px-3 py-2">Rev</th>
                <th className="px-3 py-2">Title</th>
                <th className="px-3 py-2">Discipline</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Asset types</th>
                <th className="px-3 py-2">Assets</th>
                <th className="px-3 py-2">Date</th>
              </tr>
            </thead>
            <tbody>
              {drawings.map((d) => (
                <tr key={d.id} className="border-t border-slate-100 align-top dark:border-slate-800">
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">{d.drawingNumber ?? "—"}</td>
                  <td className="px-3 py-2">{d.revision ?? ""}</td>
                  <td className="px-3 py-2">
                    <Link to={`/drawings/${d.id}`} className="text-brand-600 hover:underline">
                      {d.title}
                    </Link>
                    <div className="flex gap-2 text-[11px] text-slate-400">
                      {!d.file && <span>No file</span>}
                      {d.lat !== null && <span title={`${d.lat}, ${d.lon}`}>Located</span>}
                    </div>
                  </td>
                  <td className="px-3 py-2">{d.discipline ? titleCase(d.discipline) : ""}</td>
                  <td className="px-3 py-2">{d.status ? titleCase(d.status) : ""}</td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      {d.assetTypes.map((t) => (
                        <span key={t.id} className="rounded-full px-2 py-0.5 text-[11px] text-white" style={{ backgroundColor: t.color ?? "#64748b" }}>
                          {t.label}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {d.assets.map((a, i) => (
                      <span key={a.id}>
                        {i > 0 && ", "}
                        <Link to={`/assets/${a.id}`} className="text-brand-600 hover:underline">
                          {a.name}
                        </Link>
                      </span>
                    ))}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs">{d.drawingDate ? formatDate(d.drawingDate) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
