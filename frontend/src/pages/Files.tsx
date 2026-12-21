import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, apiErrorMessage } from "../api/client";
import type { FileDocument } from "../api/types";
import { useAuth } from "../lib/AuthContext";
import { formatBytes, formatDate } from "../lib/format";

export default function Files() {
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const [expandedRevisions, setExpandedRevisions] = useState<string | null>(null);

  const category = params.get("category") ?? undefined;
  const unassigned = params.get("unassigned") === "true";
  const q = params.get("q") ?? undefined;
  const page = Number(params.get("page") ?? 1);

  const { data: assets } = useQuery({ queryKey: ["assets"], queryFn: () => api.assets.list() });
  const { data: facets } = useQuery({ queryKey: ["file-facets"], queryFn: api.files.facets });
  const { data, isLoading } = useQuery({
    queryKey: ["files", { category, unassigned, q, page }],
    queryFn: () => api.files.list({ category, unassigned, q, page, pageSize: 50 }),
  });
  const { data: stats } = useQuery({ queryKey: ["stats"], queryFn: api.stats });
  const { data: savedSearches } = useQuery({
    queryKey: ["saved-searches", "files"],
    queryFn: () => api.savedSearches.list("files"),
  });
  const { data: revisions } = useQuery({
    queryKey: ["files", "revisions", expandedRevisions],
    queryFn: () => api.files.revisions(expandedRevisions!),
    enabled: !!expandedRevisions,
  });

  const saveSearch = useMutation({
    mutationFn: (name: string) => api.savedSearches.create(name, "files", { category, unassigned, q }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["saved-searches", "files"] }),
  });

  const deleteFile = useMutation({
    mutationFn: (id: string) => api.files.remove(id),
    onSuccess: () => {
      for (const key of ["files", "stats", "drawings"]) queryClient.invalidateQueries({ queryKey: [key] });
    },
    onError: (err: Error) => window.alert(apiErrorMessage(err, "Couldn't delete it. Please try again.")),
  });

  const removeSavedSearch = useMutation({
    mutationFn: (id: string) => api.savedSearches.remove(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["saved-searches", "files"] }),
  });

  const assignAsset = useMutation({
    mutationFn: ({ id, assetId }: { id: string; assetId: string | null }) => api.files.update(id, { assetId }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["files"] }),
  });

  const editFile = useMutation({
    mutationFn: ({ id, ...data }: { id: string; category?: string | null; description?: string | null }) =>
      api.files.update(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["files"] });
      queryClient.invalidateQueries({ queryKey: ["file-facets"] });
    },
    onError: (err) => window.alert(apiErrorMessage(err, "Couldn't save the change.")),
  });

  const summarize = useMutation({
    mutationFn: (f: FileDocument) => api.files.aiSummary(f.id).then((r) => ({ file: f, summary: r.summary })),
    onSuccess: ({ file, summary }) => {
      const question = file.description ? "Replace the description with this?" : "Save it as the description?";
      if (window.confirm(`AI summary of ${file.fileName}:\n\n${summary}\n\n${question}`)) {
        editFile.mutate({ id: file.id, description: summary });
      }
    },
    onError: (err) => window.alert(apiErrorMessage(err, "Couldn't summarise this file.")),
  });

  const setLabel = useMutation({
    mutationFn: ({ id, revisionLabel }: { id: string; revisionLabel: string | null }) =>
      api.files.update(id, { revisionLabel }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["files"] });
      queryClient.invalidateQueries({ queryKey: ["files", "revisions"] });
    },
  });

  const linkRevision = useMutation({
    mutationFn: ({ id, rootId }: { id: string; rootId: string }) => api.files.linkRevision(id, rootId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["files"] });
      queryClient.invalidateQueries({ queryKey: ["files", "revisions"] });
    },
  });

  const unlinkRevision = useMutation({
    mutationFn: (id: string) => api.files.unlinkRevision(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["files"] });
      queryClient.invalidateQueries({ queryKey: ["files", "revisions"] });
    },
  });

  const runOcr = useMutation({
    mutationFn: (id: string) => api.files.runOcr(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["files"] }),
    onError: (err: Error) => window.alert(apiErrorMessage(err, "That didn't work. Please try again.")),
  });

  async function promptLinkRevision(file: FileDocument) {
    if (!file.assetId) {
      window.alert("Assign this document to an asset first, so its sibling documents can be listed.");
      return;
    }
    const siblings = await api.files.list({ assetId: file.assetId, pageSize: 200 });
    const candidates = siblings.items.filter((f) => f.id !== file.id);
    if (!candidates.length) {
      window.alert("No other documents on this asset to link as a revision of.");
      return;
    }
    const name = window.prompt(
      `Which document is this a revision of? Type (part of) its filename:\n\n${candidates
        .map((f) => `- ${f.fileName}`)
        .join("\n")}`,
    );
    if (!name?.trim()) return;
    const matches = candidates.filter((f) => f.fileName.toLowerCase().includes(name.trim().toLowerCase()));
    if (matches.length === 0) {
      window.alert("No document matched that name.");
    } else if (matches.length > 1) {
      window.alert(`That matched ${matches.length} documents — type more of the filename to narrow it down.`);
    } else {
      linkRevision.mutate({ id: file.id, rootId: matches[0].id });
    }
  }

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
          className="w-full rounded-md border border-slate-300 px-2 py-1 text-sm sm:w-auto dark:border-slate-700 dark:bg-slate-900"
        />
        <select
          value={category ?? ""}
          onChange={(e) => updateParam("category", e.target.value || undefined)}
          className="rounded-md border border-slate-300 px-2 py-1 text-sm dark:border-slate-700 dark:bg-slate-900"
        >
          <option value="">All categories</option>
          {(facets?.categories ?? ["drawing", "document", "spreadsheet", "other"]).map((c) => (
            <option key={c} value={c}>
              {c.charAt(0).toUpperCase() + c.slice(1)}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            checked={unassigned}
            onChange={(e) => updateParam("unassigned", e.target.checked ? "true" : undefined)}
          />
          Unassigned only
        </label>
        {isAdmin && (
          <Link to="/upload?type=files" className="text-xs text-brand-600 hover:underline">
            Upload files
          </Link>
        )}
        <a href={api.files.exportCsvUrl({ category, unassigned, q })} className="text-xs text-brand-600 hover:underline">
          Export CSV
        </a>
        {isAdmin && (
          <button
            onClick={() => {
              const name = window.prompt("Name this search");
              if (name?.trim()) saveSearch.mutate(name.trim());
            }}
            className="ml-auto text-xs text-brand-600 hover:underline"
          >
            + Save current search
          </button>
        )}
      </div>

      {!!savedSearches?.length && (
        <div className="mb-4 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500">Saved:</span>
          {savedSearches.map((s) => (
            <span
              key={s.id}
              className="flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 dark:bg-slate-800"
            >
              <button onClick={() => applySavedSearch(s.params)} className="hover:underline">
                {s.name}
              </button>
              {isAdmin && (
                <button onClick={() => removeSavedSearch.mutate(s.id)} className="text-slate-400 hover:text-red-600">
                  ×
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {isLoading ? (
        <p className="text-slate-500">Loading…</p>
      ) : !data?.items.length ? (
        <p className="text-slate-500">No files found.</p>
      ) : (
        <>
          <div className="glass overflow-x-auto rounded-lg">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="bg-slate-100 text-left text-slate-500 dark:bg-slate-900">
                <tr>
                  <th className="px-3 py-2">Name</th>
                  <th className="px-3 py-2">Category</th>
                  <th className="px-3 py-2">Size</th>
                  <th className="px-3 py-2">Modified</th>
                  <th className="px-3 py-2">Asset</th>
                  <th className="px-3 py-2">Revision</th>
                  {stats?.ocrEnabled && <th className="px-3 py-2">OCR</th>}
                </tr>
              </thead>
              <tbody>
                {data.items.map((f) => (
                  <Fragment key={f.id}>
                    <tr className="border-t border-slate-100 dark:border-slate-800">
                      <td className="px-3 py-2">
                        <a href={api.files.downloadUrl(f.id)} className="text-brand-600 hover:underline">
                          {f.fileName}
                        </a>
                        <div className="text-[11px] text-slate-400">{f.relPath}</div>
                        {f.description && (
                          <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{f.description}</div>
                        )}
                        {isAdmin && (
                          <button
                            onClick={() => {
                              const description = window.prompt(`Description for ${f.fileName}`, f.description ?? "");
                              if (description !== null && description.trim() !== (f.description ?? "")) {
                                editFile.mutate({ id: f.id, description: description.trim() || null });
                              }
                            }}
                            className="text-[11px] text-brand-600 hover:underline"
                          >
                            {f.description ? "Edit description" : "Add description"}
                          </button>
                        )}
                        {isAdmin && stats?.aiEnabled && (
                          <button
                            onClick={() => summarize.mutate(f)}
                            disabled={summarize.isPending}
                            className="ml-2 text-[11px] text-brand-600 hover:underline disabled:opacity-50"
                          >
                            {summarize.isPending && summarize.variables?.id === f.id ? "Summarising…" : "Summarise (AI)"}
                          </button>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {isAdmin ? (
                          <select
                            value={f.category ?? ""}
                            onChange={(e) => {
                              let next: string | null = e.target.value || null;
                              if (next === "__new") {
                                next = window.prompt("New file type")?.trim() || null;
                                if (!next) return;
                              }
                              editFile.mutate({ id: f.id, category: next });
                            }}
                            className="rounded-md border border-slate-300 px-1.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
                          >
                            <option value="">No type</option>
                            {[...new Set([...(facets?.categories ?? []), ...(f.category ? [f.category] : [])])]
                              .sort((a, b) => a.localeCompare(b))
                              .map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            <option value="__new">New type…</option>
                          </select>
                        ) : (
                          f.category
                        )}
                      </td>
                      <td className="px-3 py-2">{formatBytes(f.fileSize)}</td>
                      <td className="px-3 py-2">{formatDate(f.modifiedAt)}</td>
                      <td className="px-3 py-2">
                        <select
                          value={f.assetId ?? ""}
                          disabled={!isAdmin}
                          onChange={(e) => assignAsset.mutate({ id: f.id, assetId: e.target.value || null })}
                          className="rounded-md border border-slate-300 px-1.5 py-1 text-xs disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900"
                        >
                          <option value="">Unassigned</option>
                          {assets?.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {f.revisionLabel && (
                            <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300">
                              {f.revisionLabel}
                            </span>
                          )}
                          {isAdmin && (
                            <button
                              onClick={() => {
                                const label = window.prompt("Revision label (e.g. Rev A)", f.revisionLabel ?? "");
                                if (label !== null)
                                  setLabel.mutate({ id: f.id, revisionLabel: label.trim() || null });
                              }}
                              className="text-[11px] text-brand-600 hover:underline"
                            >
                              Label
                            </button>
                          )}
                          {isAdmin &&
                            (f.revisionOfId ? (
                              <button
                                onClick={() => unlinkRevision.mutate(f.id)}
                                className="text-[11px] text-slate-500 hover:underline"
                              >
                                Unlink
                              </button>
                            ) : (
                              <button
                                onClick={() => promptLinkRevision(f)}
                                className="text-[11px] text-slate-500 hover:underline"
                              >
                                Link to…
                              </button>
                            ))}
                          <button
                            onClick={() => setExpandedRevisions(expandedRevisions === f.id ? null : f.id)}
                            className="text-[11px] text-slate-500 hover:underline"
                          >
                            History
                          </button>
                          {isAdmin && (
                            <button
                              onClick={() => {
                                if (window.confirm(`Move "${f.fileName}" to the Trash? You can restore it from there.`)) deleteFile.mutate(f.id);
                              }}
                              className="text-[11px] text-red-600 hover:underline"
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      </td>
                      {stats?.ocrEnabled && (
                        <td className="px-3 py-2">
                          {f.ocrText ? (
                            <span className="text-[11px] text-slate-500" title={f.ocrText}>
                              {f.ocrText.slice(0, 40)}
                              {f.ocrText.length > 40 ? "…" : ""}
                            </span>
                          ) : isAdmin ? (
                            <button
                              onClick={() => runOcr.mutate(f.id)}
                              disabled={runOcr.isPending}
                              className="text-[11px] text-brand-600 hover:underline disabled:opacity-50"
                            >
                              Extract text
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400">—</span>
                          )}
                        </td>
                      )}
                    </tr>
                    {expandedRevisions === f.id && (
                      <tr className="border-t border-slate-100 bg-slate-50 dark:border-slate-800 dark:bg-slate-900/50">
                        <td colSpan={stats?.ocrEnabled ? 7 : 6} className="px-3 py-2">
                          {revisions && revisions.length > 1 ? (
                            <ul className="space-y-1 text-xs">
                              {revisions.map((r) => (
                                <li key={r.id} className="flex items-center gap-2">
                                  <a href={api.files.downloadUrl(r.id)} className="text-brand-600 hover:underline">
                                    {r.fileName}
                                  </a>
                                  {r.revisionLabel && <span className="text-slate-500">({r.revisionLabel})</span>}
                                  <span className="text-slate-400">{formatDate(r.modifiedAt)}</span>
                                  {r.id === f.id && <span className="text-slate-400">— this document</span>}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="text-xs text-slate-500">No other revisions linked yet.</p>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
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
