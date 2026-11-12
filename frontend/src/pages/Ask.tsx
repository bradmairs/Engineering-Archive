import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import Highlight from "../components/Highlight";
import { SEVERITY_STYLE, STATUS_STYLE } from "../lib/defects";
import { formatDate } from "../lib/format";

const EXAMPLES = [
  "Photos of corroded valves",
  "What's the minimum cover for pipes under roads?",
  "Open defects at pump stations",
  "Culvert drawings from 2024",
];

export default function Ask() {
  const [params, setParams] = useSearchParams();
  const [question, setQuestion] = useState(params.get("q") ?? "");
  const ask = useMutation({ mutationFn: (q: string) => api.ask(q) });

  useEffect(() => {
    const q = params.get("q");
    if (q && q !== ask.variables) {
      setQuestion(q);
      ask.mutate(q);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  function submit(e?: FormEvent, q = question) {
    e?.preventDefault();
    if (q.trim().length < 3) return;
    setParams({ q: q.trim() });
  }

  const r = ask.data;
  const total = r ? r.media.length + r.files.length + r.standards.length + r.defects.length : 0;

  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="mb-1 text-xl font-semibold">Ask the archive</h1>
      <p className="mb-4 text-sm text-slate-500">
        Ask in plain English. Searches photo descriptions and notes, document text, standards and defects.
      </p>

      <form onSubmit={submit} className="mb-3 flex gap-2">
        <input
          autoFocus
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="e.g. photos of corroded valves at Culvert 12 from 2024"
          className="glass min-w-0 flex-1 rounded-full px-4 py-2 text-sm"
        />
        <button type="submit" disabled={ask.isPending || question.trim().length < 3} className="btn-primary">
          {ask.isPending ? "Searching…" : "Ask"}
        </button>
      </form>

      {!r && !ask.isPending && (
        <div className="flex flex-wrap gap-2">
          {EXAMPLES.map((ex) => (
            <button key={ex} onClick={() => submit(undefined, ex)} className="btn-secondary text-xs">
              {ex}
            </button>
          ))}
        </div>
      )}

      {ask.isPending && <p className="text-sm text-slate-500">Reading the archive… (AI answers take a few seconds)</p>}
      {ask.isError && <p className="text-sm text-red-600">{(ask.error as Error).message}</p>}

      {r && !ask.isPending && (
        <div className="space-y-6">
          <div className="glass rounded-lg p-4">
            {r.answer ? (
              <p className="whitespace-pre-line text-sm leading-relaxed">{r.answer}</p>
            ) : (
              <p className="text-sm text-slate-500">
                {total ? `Found ${total} matching item${total === 1 ? "" : "s"}.` : "Nothing matched that question."}
                {!r.aiEnabled && " (AI is off on this server, so this is a keyword search.)"}
              </p>
            )}
            <p className="mt-2 text-[11px] text-slate-400">
              Searched for: {r.interpretation.keywords.join(", ") || "—"}
              {r.matchedAssets.length > 0 && ` · asset: ${r.matchedAssets.map((a) => a.name).join(", ")}`}
              {(r.interpretation.from || r.interpretation.to) &&
                ` · dates: ${r.interpretation.from ?? "…"} to ${r.interpretation.to ?? "…"}`}
              {r.interpretation.usedAi ? " · interpreted by AI" : ""}
            </p>
          </div>

          {r.standards.length > 0 && (
            <section>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                In standards ({r.standards.length})
              </h2>
              <ul className="space-y-2">
                {r.standards.map((s) => (
                  <li key={`${s.documentId}-${s.page}`} className="glass rounded-lg px-3 py-2 text-sm">
                    <Link
                      to={`/standards/${s.profile.id}?doc=${s.documentId}&page=${s.page}`}
                      className="font-medium text-brand-600 hover:underline"
                    >
                      {s.filename} — page {s.page}
                    </Link>
                    <span className="ml-2 text-xs text-slate-500">{s.profile.name}</span>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                      <Highlight text={s.snippet} />
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {r.defects.length > 0 && (
            <section>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Defects ({r.defects.length})</h2>
              <ul className="space-y-1 text-sm">
                {r.defects.map((d) => (
                  <li key={d.id}>
                    <span className={`mr-1.5 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${SEVERITY_STYLE[d.severity]}`}>
                      {d.severity}
                    </span>
                    {d.title} <span className={`text-xs ${STATUS_STYLE[d.status]}`}>{d.status}</span>
                    {d.asset && (
                      <Link to={`/assets/${d.asset.id}`} className="ml-2 text-xs text-brand-600 hover:underline">
                        {d.asset.name}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {r.media.length > 0 && (
            <section>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Photos & videos ({r.media.length})
              </h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
                {r.media.map((m) => (
                  <Link key={m.id} to={`/media/${m.id}`} className="group">
                    {m.hasThumbnail ? (
                      <img src={api.media.thumbnailUrl(m.id)} alt="" loading="lazy" className="aspect-square w-full rounded object-cover" />
                    ) : (
                      <div className="flex aspect-square items-center justify-center rounded bg-slate-200 dark:bg-slate-800">🎬</div>
                    )}
                    <p className="mt-1 line-clamp-2 text-[11px] text-slate-600 group-hover:text-brand-600 dark:text-slate-400">
                      {m.description ?? m.fileName}
                    </p>
                    <p className="text-[10px] text-slate-400">
                      {m.capturedAt ? formatDate(m.capturedAt) : ""}
                      {m.asset ? ` · ${m.asset.name}` : ""}
                    </p>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {r.files.length > 0 && (
            <section>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Documents ({r.files.length})</h2>
              <ul className="space-y-1.5 text-sm">
                {r.files.map((f) => (
                  <li key={f.id}>
                    <a href={api.files.downloadUrl(f.id)} className="text-brand-600 hover:underline">
                      {f.fileName}
                    </a>
                    <span className="ml-2 text-xs text-slate-500">
                      {[f.category, f.asset?.name].filter(Boolean).join(" · ")}
                    </span>
                    {f.snippet && (
                      <p className="text-xs text-slate-500">
                        <Highlight text={f.snippet} />
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
