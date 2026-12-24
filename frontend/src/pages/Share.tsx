import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { api } from "../api/client";
import { Logo } from "../components/Logo";
import { formatBytes, formatDate, formatDateTime } from "../lib/format";

/**
 * Public, unauthenticated page behind a guest share link — no NavBar/login,
 * rendered outside the normal authenticated app shell (see App.tsx). Anyone
 * with the link can view/download the shared asset's media/files or a
 * single site visit report, until it expires.
 */
export default function Share() {
  const { token } = useParams<{ token: string }>();
  const { data, isLoading, error } = useQuery({
    queryKey: ["public-share", token],
    queryFn: () => api.publicShare.get(token!),
    enabled: !!token,
    retry: false,
  });

  return (
    <div className="mx-auto min-h-screen max-w-4xl px-4 py-8">
      <div className="mb-6 flex items-center gap-3">
        <Logo />
        <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">Siris Engineering Archive — shared link</p>
      </div>

      {isLoading ? (
        <p className="text-slate-500">Loading…</p>
      ) : error || !data ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
          This link is invalid or has expired.
        </p>
      ) : data.kind === "report" ? (
        <div>
          <h1 className="text-xl font-semibold">{data.report.title}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {data.report.photoCount} photo{data.report.photoCount === 1 ? "" : "s"} · generated{" "}
            {formatDateTime(data.report.createdAt)}
            {(data.report.fromDate || data.report.toDate) &&
              ` · ${data.report.fromDate ? formatDate(data.report.fromDate) : "…"} – ${
                data.report.toDate ? formatDate(data.report.toDate) : "…"
              }`}
          </p>
          {data.report.notes && <p className="mt-4 whitespace-pre-wrap text-sm">{data.report.notes}</p>}
          <a
            href={api.publicShare.reportDownloadUrl(token!)}
            target="_blank"
            rel="noreferrer"
            className="mt-6 inline-block rounded-full bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 shadow-glow"
          >
            Download PDF
          </a>
        </div>
      ) : (
        <div>
          <h1 className="text-xl font-semibold">{data.asset.name}</h1>
          {data.asset.type && <p className="text-sm text-slate-500">{data.asset.type}</p>}
          {data.asset.description && <p className="mt-1 text-sm">{data.asset.description}</p>}
          {data.asset.address && <p className="mt-1 text-xs text-slate-500">{data.asset.address}</p>}
          <p className="mt-2 text-xs text-slate-400">This link expires {formatDateTime(data.expiresAt)}.</p>

          {data.media.length > 0 && (
            <section className="mt-6">
              <h2 className="mb-3 text-sm font-semibold text-slate-500">Media ({data.media.length})</h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {data.media.map((m) => (
                  <a
                    key={m.id}
                    href={api.publicShare.mediaOriginalUrl(token!, m.id)}
                    target="_blank"
                    rel="noreferrer"
                    className="glass block overflow-hidden rounded-lg"
                  >
                    <div className="aspect-square bg-slate-100 dark:bg-slate-800">
                      {m.hasThumbnail ? (
                        <img
                          src={api.publicShare.mediaThumbnailUrl(token!, m.id)}
                          alt={m.fileName}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full items-center justify-center text-xs text-slate-400">
                          No preview
                        </div>
                      )}
                    </div>
                    <div className="truncate p-2 text-xs">{m.fileName}</div>
                  </a>
                ))}
              </div>
            </section>
          )}

          {data.files.length > 0 && (
            <section className="mt-6">
              <h2 className="mb-3 text-sm font-semibold text-slate-500">Files ({data.files.length})</h2>
              <ul className="glass divide-y divide-slate-100 rounded-lg dark:divide-slate-800">
                {data.files.map((f) => (
                  <li key={f.id} className="flex items-center justify-between px-3 py-2 text-sm">
                    <a
                      href={api.publicShare.fileDownloadUrl(token!, f.id)}
                      className="text-brand-600 hover:underline"
                    >
                      {f.fileName}
                    </a>
                    <span className="text-xs text-slate-500">{formatBytes(f.fileSize)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {!data.media.length && !data.files.length && (
            <p className="mt-6 text-sm text-slate-500">Nothing has been added to this asset yet.</p>
          )}
        </div>
      )}
    </div>
  );
}
