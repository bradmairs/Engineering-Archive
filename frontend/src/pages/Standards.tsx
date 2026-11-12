import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import Highlight from "../components/Highlight";
import type { StandardsLibraryDocument, StandardsProfileSummary } from "../api/types";
import { useAuth } from "../lib/AuthContext";
import { formatBytes, formatDate } from "../lib/format";
import { canPreview } from "../lib/standards";

export default function Standards() {
  const { isAdmin } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "documents" ? "documents" : "standards";
  const q = params.get("q") ?? "";
  const category = params.get("category") ?? "";
  const jurisdiction = params.get("jurisdiction") ?? "";

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }

  const standards = useQuery({ queryKey: ["standards"], queryFn: api.standards.list });
  const documents = useQuery({ queryKey: ["standard-documents"], queryFn: api.standards.documents });

  const items = standards.data?.items ?? [];
  const docs = documents.data?.items ?? [];

  return (
    <div>
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">Standards</h1>
          <p className="mt-1 text-sm text-slate-500">
            Look up design standards, specifications and their source documents. The same profiles and PDFs are
            served live to the Siris Engineering Reviewer at review time.
          </p>
        </div>
        {isAdmin && (
          <Link
            to="/standards/new"
            className="shrink-0 rounded-full bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 shadow-glow"
          >
            + New standard
          </Link>
        )}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex rounded-md border border-slate-300 p-0.5 text-sm dark:border-slate-700">
          {(
            [
              ["standards", `Standards (${items.length})`],
              ["documents", `Documents (${docs.length})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setParam("tab", key === "standards" ? "" : key)}
              className={`rounded px-3 py-1 ${
                tab === key ? "bg-brand-600 text-white" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={q}
          onChange={(e) => setParam("q", e.target.value)}
          placeholder={tab === "standards" ? "Search standards, rules, clauses…" : "Search documents…"}
          className="min-w-[14rem] flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
        />
      </div>

      {tab === "standards" ? (
        <StandardsGrid
          items={items}
          loading={standards.isLoading}
          q={q}
          category={category}
          jurisdiction={jurisdiction}
          setParam={setParam}
        />
      ) : (
        <DocumentsList docs={docs} loading={documents.isLoading} q={q} />
      )}

      <TextHits q={q} />
    </div>
  );
}

function StandardsGrid({
  items,
  loading,
  q,
  category,
  jurisdiction,
  setParam,
}: {
  items: StandardsProfileSummary[];
  loading: boolean;
  q: string;
  category: string;
  jurisdiction: string;
  setParam: (key: string, value: string) => void;
}) {
  const categories = useMemo(() => [...new Set(items.map((p) => p.category).filter(Boolean) as string[])].sort(), [items]);
  const jurisdictions = useMemo(
    () => [...new Set(items.map((p) => p.jurisdiction).filter(Boolean) as string[])].sort(),
    [items],
  );

  const needle = q.trim().toLowerCase();
  const filtered = items.filter((p) => {
    if (category && p.category !== category) return false;
    if (jurisdiction && p.jurisdiction !== jurisdiction) return false;
    if (!needle) return true;
    return [p.name, p.slug, p.description, p.category, p.jurisdiction, p.rulesYaml]
      .filter(Boolean)
      .some((field) => field!.toLowerCase().includes(needle));
  });

  const ruleHit = (p: StandardsProfileSummary) =>
    needle !== "" &&
    ![p.name, p.slug, p.description, p.category, p.jurisdiction].some((f) => f?.toLowerCase().includes(needle));

  if (loading) return <p className="text-slate-500">Loading…</p>;
  if (!items.length) return <p className="text-slate-500">No standards defined yet.</p>;

  return (
    <>
      {(categories.length > 0 || jurisdictions.length > 0) && (
        <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          <Chip active={!category} onClick={() => setParam("category", "")}>
            All categories
          </Chip>
          {categories.map((c) => (
            <Chip key={c} active={category === c} onClick={() => setParam("category", category === c ? "" : c)}>
              {c}
            </Chip>
          ))}
          {jurisdictions.length > 1 && (
            <select
              value={jurisdiction}
              onChange={(e) => setParam("jurisdiction", e.target.value)}
              className="ml-auto rounded-md border border-slate-300 px-2 py-1 text-sm dark:border-slate-700 dark:bg-slate-900"
            >
              <option value="">All jurisdictions</option>
              {jurisdictions.map((j) => (
                <option key={j} value={j}>
                  {j}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {!filtered.length ? (
        <p className="text-slate-500">Nothing matches that search.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((p) => (
            <Link
              key={p.id}
              to={`/standards/${p.id}`}
              className="glass flex flex-col rounded-lg p-4 hover:border-brand-500 hover:bg-slate-50 dark:hover:bg-slate-900"
            >
              <div className="mb-1 flex flex-wrap items-center gap-1.5">
                {p.category && <Badge tone="brand">{p.category}</Badge>}
                {p.jurisdiction && <Badge>{p.jurisdiction}</Badge>}
                {p.abstract && <Badge>base</Badge>}
              </div>
              <h2 className="font-semibold">{p.name}</h2>
              <p className="mb-2 font-mono text-[11px] text-slate-400">
                {p.slug}
                {p.extendsSlug ? ` · builds on ${p.extendsSlug}` : ""}
              </p>
              {p.description && <p className="mb-3 line-clamp-3 text-sm text-slate-600 dark:text-slate-400">{p.description}</p>}
              <div className="mt-auto flex flex-wrap gap-x-3 text-xs text-slate-500">
                {p.rulesValid ? (
                  <span>{p.ruleCount} rule{p.ruleCount === 1 ? "" : "s"}</span>
                ) : (
                  <span className="text-red-600">rules invalid</span>
                )}
                <span>
                  {p.documentCount} document{p.documentCount === 1 ? "" : "s"}
                </span>
                {ruleHit(p) && <span className="text-brand-600">match in rules</span>}
              </div>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

function DocumentsList({ docs, loading, q }: { docs: StandardsLibraryDocument[]; loading: boolean; q: string }) {
  const needle = q.trim().toLowerCase();
  const filtered = docs.filter(
    (d) =>
      !needle ||
      [d.filename, d.description, d.profile.name, d.profile.category, d.profile.jurisdiction]
        .filter(Boolean)
        .some((f) => f!.toLowerCase().includes(needle)),
  );

  if (loading) return <p className="text-slate-500">Loading…</p>;
  if (!docs.length) return <p className="text-slate-500">No reference documents have been uploaded yet.</p>;
  if (!filtered.length) return <p className="text-slate-500">Nothing matches that search.</p>;

  return (
    <ul className="space-y-2">
      {filtered.map((d) => (
        <li
          key={d.id}
          className="glass flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-3"
        >
          <div className="min-w-0">
            <Link
              to={`/standards/${d.profile.id}?doc=${d.id}`}
              className="break-all font-medium text-brand-600 hover:underline"
            >
              {d.filename}
            </Link>
            <p className="text-xs text-slate-500">
              <Link to={`/standards/${d.profile.id}`} className="hover:underline">
                {d.profile.name}
              </Link>
              {" · "}
              {formatBytes(d.fileSize)} · {formatDate(d.uploadedAt)}
              {d.description ? ` · ${d.description}` : ""}
            </p>
          </div>
          <div className="flex shrink-0 gap-3 text-sm">
            {canPreview(d) && (
              <Link to={`/standards/${d.profile.id}?doc=${d.id}`} className="text-brand-600 hover:underline">
                View
              </Link>
            )}
            <a href={api.standards.documentDownloadUrl(d.profile.id, d.id)} className="text-brand-600 hover:underline">
              Download
            </a>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-full border px-3 py-0.5 ${
        active
          ? "border-brand-600 bg-brand-600 text-white"
          : "border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
      }`}
    >
      {children}
    </button>
  );
}

function Badge({ children, tone }: { children: React.ReactNode; tone?: "brand" }) {
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[11px] ${
        tone === "brand"
          ? "bg-brand-100 text-brand-700 dark:bg-brand-900/40 dark:text-brand-300"
          : "bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
      }`}
    >
      {children}
    </span>
  );
}

/** Page-level matches inside the uploaded standards documents themselves. */
function TextHits({ q }: { q: string }) {
  const [debounced, setDebounced] = useState(q);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 350);
    return () => clearTimeout(t);
  }, [q]);
  const enabled = debounced.length >= 3;
  const { data, isFetching } = useQuery({
    queryKey: ["standards-text", debounced],
    queryFn: () => api.standards.searchText(debounced),
    enabled,
  });
  if (!enabled) return null;

  return (
    <section className="mt-8">
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
        Inside the documents {data ? `(${data.items.length}${data.items.length >= 40 ? "+" : ""})` : ""}
        {isFetching && <span className="ml-2 font-normal normal-case">searching…</span>}
      </h2>
      {data && !data.items.length && (
        <p className="text-sm text-slate-500">
          No page contains all of those words.
          {data.indexedDocuments === 0 && " (No documents have been indexed yet.)"}
        </p>
      )}
      <ul className="space-y-2">
        {data?.items.map((hit) => (
          <li key={`${hit.documentId}-${hit.page}`} className="glass rounded-lg px-4 py-3">
            <Link
              to={`/standards/${hit.profile.id}?doc=${hit.documentId}&page=${hit.page}`}
              className="font-medium text-brand-600 hover:underline"
            >
              {hit.filename} — page {hit.page}
              {hit.pageCount ? ` of ${hit.pageCount}` : ""}
            </Link>
            <span className="ml-2 text-xs text-slate-500">{hit.profile.name}</span>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
              <Highlight text={hit.snippet} />
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
