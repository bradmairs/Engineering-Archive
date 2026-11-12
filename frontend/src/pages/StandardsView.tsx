import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import type { StandardsDocument, StandardsProfileRef } from "../api/types";
import { useAuth } from "../lib/AuthContext";
import { formatBytes, formatDate } from "../lib/format";
import { canPreview, findDocumentForRule, formatRuleValue } from "../lib/standards";

type ViewDoc = StandardsDocument & { from: StandardsProfileRef | null };

export default function StandardsView() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { isAdmin } = useAuth();
  const [params, setParams] = useSearchParams();
  const openDocId = params.get("doc");
  const openPage = Number(params.get("page")) || null;

  const [filter, setFilter] = useState("");
  const [unverifiedOnly, setUnverifiedOnly] = useState(false);
  const [scope, setScope] = useState<"applied" | "own">("applied");

  const { data: profile, isLoading, error } = useQuery({
    queryKey: ["standards", id],
    queryFn: () => api.standards.get(id!),
    enabled: !!id,
  });

  const docs: ViewDoc[] = useMemo(
    () => [
      ...(profile?.documents ?? []).map((d) => ({ ...d, from: null })),
      ...(profile?.inheritedDocuments ?? []).map(({ profile: from, ...d }) => ({ ...d, from })),
    ],
    [profile],
  );

  if (isLoading) return <p className="text-slate-500">Loading…</p>;
  if (error || !profile) {
    return (
      <div>
        <p className="mb-3 text-slate-500">That standard could not be found.</p>
        <Link to="/standards" className="text-brand-600 hover:underline">
          ← Back to Standards
        </Link>
      </div>
    );
  }

  const openDoc = docs.find((d) => d.id === openDocId) ?? null;
  const hasBase = profile.ancestors.length > 0;
  const showApplied = hasBase && scope === "applied";
  const baseRules = showApplied
    ? profile.effectiveRules
    : profile.rules.map((r) => ({ ...r, source: { id: profile.id, slug: profile.slug, name: profile.name }, overrides: null }));

  const needle = filter.trim().toLowerCase();
  const rules = baseRules.filter((r) => {
    if (unverifiedOnly && r.verified) return false;
    if (!needle) return true;
    return [r.title, r.parameter, r.document, r.clause, r.note, r.id, formatRuleValue(r.value)]
      .filter(Boolean)
      .some((f) => f!.toLowerCase().includes(needle));
  });

  function openViewer(docId: string | null) {
    const next = new URLSearchParams(params);
    if (docId) next.set("doc", docId);
    else next.delete("doc");
    next.delete("page");
    setParams(next, { replace: false });
    if (docId) window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <div className="mx-auto max-w-6xl">
      <button onClick={() => navigate("/standards")} className="mb-4 text-sm text-brand-600 hover:underline">
        ← All standards
      </button>

      <div className="mb-5 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[11px]">
            {profile.category && (
              <span className="rounded-full bg-brand-100 px-2 py-0.5 text-brand-700 dark:bg-brand-900/40 dark:text-brand-300">
                {profile.category}
              </span>
            )}
            {profile.jurisdiction && (
              <span className="rounded-full bg-slate-200 px-2 py-0.5 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                {profile.jurisdiction}
              </span>
            )}
            {profile.abstract && (
              <span className="rounded-full bg-slate-200 px-2 py-0.5 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                base profile
              </span>
            )}
          </div>
          <h1 className="text-xl font-semibold">{profile.name}</h1>
          <p className="font-mono text-xs text-slate-400">{profile.slug}</p>
          {profile.description && <p className="mt-2 max-w-3xl text-sm text-slate-600 dark:text-slate-300">{profile.description}</p>}

          {(hasBase || profile.children.length > 0 || profile.missingParent) && (
            <div className="mt-3 space-y-1 text-sm text-slate-500">
              {hasBase && (
                <p>
                  Builds on:{" "}
                  {profile.ancestors.map((a, i) => (
                    <span key={a.id}>
                      {i > 0 && " → "}
                      <Link to={`/standards/${a.id}`} className="text-brand-600 hover:underline">
                        {a.name}
                      </Link>
                    </span>
                  ))}
                </p>
              )}
              {profile.missingParent && (
                <p className="text-amber-600">
                  Extends "{profile.missingParent}", which doesn't exist here — its rules aren't included.
                </p>
              )}
              {profile.children.length > 0 && (
                <p>
                  Used as a base by:{" "}
                  {profile.children.map((c, i) => (
                    <span key={c.id}>
                      {i > 0 && ", "}
                      <Link to={`/standards/${c.id}`} className="text-brand-600 hover:underline">
                        {c.name}
                      </Link>
                    </span>
                  ))}
                </p>
              )}
            </div>
          )}
        </div>
        {isAdmin && (
          <Link
            to={`/standards/${profile.id}/edit`}
            className="shrink-0 rounded-full border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            Edit
          </Link>
        )}
      </div>

      {profile.warnings.map((w) => (
        <p key={w} className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:bg-amber-950/30 dark:text-amber-400">
          {w}
        </p>
      ))}

      <section className="mb-8">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">
          Reference documents ({docs.length})
        </h2>
        {!docs.length ? (
          <p className="text-sm text-slate-500">
            No reference documents uploaded for this standard yet.
            {isAdmin && (
              <>
                {" "}
                <Link to={`/standards/${profile.id}/edit`} className="text-brand-600 hover:underline">
                  Upload one
                </Link>
                .
              </>
            )}
          </p>
        ) : (
          <div className={openDoc ? "grid gap-4 lg:grid-cols-[300px_1fr]" : ""}>
            <ul className={openDoc ? "space-y-2 lg:max-h-[80vh] lg:overflow-y-auto" : "grid gap-2 sm:grid-cols-2 lg:grid-cols-3"}>
              {docs.map((d) => (
                <li
                  key={d.id}
                  className={`rounded-lg border px-3 py-2.5 text-sm ${
                    d.id === openDocId
                      ? "border-brand-500 bg-brand-50 dark:bg-brand-900/20"
                      : "border-slate-200 dark:border-slate-800"
                  }`}
                >
                  <p className="break-all font-medium">{d.filename}</p>
                  <p className="mb-1.5 text-xs text-slate-500">
                    {formatBytes(d.fileSize)} · {formatDate(d.uploadedAt)}
                    {d.from && (
                      <>
                        {" · from "}
                        <Link to={`/standards/${d.from.id}`} className="hover:underline">
                          {d.from.name}
                        </Link>
                      </>
                    )}
                  </p>
                  {d.description && <p className="mb-1.5 text-xs text-slate-600 dark:text-slate-400">{d.description}</p>}
                  <div className="flex gap-3 text-xs">
                    {canPreview(d) && d.id !== openDocId && (
                      <button onClick={() => openViewer(d.id)} className="text-brand-600 hover:underline">
                        View
                      </button>
                    )}
                    <a href={api.standards.documentDownloadUrl(d.profileId, d.id)} className="text-brand-600 hover:underline">
                      Download
                    </a>
                  </div>
                </li>
              ))}
            </ul>

            {openDoc && (
              <div className="glass min-w-0 overflow-hidden rounded-lg">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-800 dark:bg-slate-900">
                  <span className="min-w-0 truncate font-medium">{openDoc.filename}</span>
                  <span className="flex shrink-0 gap-3">
                    <a
                      href={api.standards.documentViewUrl(openDoc.profileId, openDoc.id)}
                      target="_blank"
                      rel="noreferrer"
                      className="text-brand-600 hover:underline"
                    >
                      Open in new tab
                    </a>
                    <a
                      href={api.standards.documentDownloadUrl(openDoc.profileId, openDoc.id)}
                      className="text-brand-600 hover:underline"
                    >
                      Download
                    </a>
                    <button onClick={() => openViewer(null)} className="text-slate-500 hover:underline">
                      Close
                    </button>
                  </span>
                </div>
                {canPreview(openDoc) ? (
                  <iframe
                    key={`${openDoc.id}-${openPage ?? 1}`}
                    title={openDoc.filename}
                    src={`${api.standards.documentViewUrl(openDoc.profileId, openDoc.id)}${openPage ? `#page=${openPage}` : ""}`}
                    className="h-[80vh] w-full bg-white"
                  />
                ) : (
                  <p className="p-4 text-sm text-slate-500">This file type can't be previewed — use Download.</p>
                )}
              </div>
            )}
          </div>
        )}
        {openDocId && !openDoc && <p className="mt-2 text-sm text-slate-500">That document no longer exists.</p>}
      </section>

      <section>
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Rules ({rules.length})</h2>
          {hasBase && (
            <div className="flex rounded-md border border-slate-300 p-0.5 text-xs dark:border-slate-700">
              {(
                [
                  ["applied", `Applied (${profile.effectiveRules.length})`],
                  ["own", `This profile only (${profile.rules.length})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setScope(key)}
                  className={`rounded px-2.5 py-0.5 ${scope === key ? "bg-brand-600 text-white" : "text-slate-600 dark:text-slate-300"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter rules…"
            className="min-w-[10rem] flex-1 rounded-md border border-slate-300 px-3 py-1 text-sm dark:border-slate-700 dark:bg-slate-900"
          />
          <label className="flex items-center gap-1.5 text-xs text-slate-500">
            <input type="checkbox" checked={unverifiedOnly} onChange={(e) => setUnverifiedOnly(e.target.checked)} />
            Unverified only
          </label>
        </div>
        {showApplied && (
          <p className="mb-2 text-xs text-slate-500">
            What the Reviewer applies: this profile's rules merged over its base profiles, a rule here replacing a
            base rule with the same parameter.
          </p>
        )}

        {profile.rulesError ? (
          <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/30 dark:text-red-400">
            This profile's rules failed to parse: {profile.rulesError}
          </p>
        ) : !baseRules.length ? (
          <p className="text-sm text-slate-500">No rules defined for this standard yet.</p>
        ) : !rules.length ? (
          <p className="text-sm text-slate-500">No rules match.</p>
        ) : (
          <div className="glass overflow-x-auto rounded-lg">
            <table className="w-full min-w-[680px] text-sm">
              <thead className="bg-slate-100 text-left text-xs text-slate-500 dark:bg-slate-900">
                <tr>
                  <th className="px-3 py-2">Requirement</th>
                  <th className="px-3 py-2">Value</th>
                  <th className="px-3 py-2">Source</th>
                  <th className="px-3 py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((r) => {
                  const doc = findDocumentForRule(r.document, docs.filter(canPreview));
                  return (
                    <tr key={`${r.source.slug}:${r.id}`} className="border-t border-slate-100 align-top dark:border-slate-800">
                      <td className="px-3 py-2">
                        <p className="font-medium">{r.title}</p>
                        <p className="font-mono text-[11px] text-slate-400">{r.parameter}</p>
                        {r.note && <p className="mt-1 text-xs text-slate-500">{r.note}</p>}
                        {showApplied && r.source.slug !== profile.slug && (
                          <p className="mt-1 text-[11px] text-slate-400">
                            from{" "}
                            <Link to={`/standards/${r.source.id}`} className="hover:underline">
                              {r.source.name}
                            </Link>
                          </p>
                        )}
                        {r.overrides && (
                          <p className="mt-1 text-[11px] text-amber-600">overrides {r.overrides.name}</p>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <span className="whitespace-pre-wrap break-words font-mono text-xs">{formatRuleValue(r.value)}</span>
                      </td>
                      <td className="px-3 py-2 text-xs">
                        {r.document || r.clause ? (
                          <>
                            <span>{r.document}</span>
                            {r.clause && <span className="text-slate-500"> · cl. {r.clause}</span>}
                            {doc && (
                              <button onClick={() => openViewer(doc.id)} className="ml-2 text-brand-600 hover:underline">
                                View
                              </button>
                            )}
                          </>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-xs">
                        {r.verified ? (
                          <span className="text-emerald-600">✓ verified</span>
                        ) : (
                          <span className="text-amber-600">unverified</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
