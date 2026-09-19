import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import MediaCard from "../components/MediaCard";
import { useAuth } from "../lib/AuthContext";
import { formatBytes, formatDateTime } from "../lib/format";

export default function AssetDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const [reportFrom, setReportFrom] = useState("");
  const [reportTo, setReportTo] = useState("");
  const [reportNotes, setReportNotes] = useState("");

  const { data: asset } = useQuery({ queryKey: ["assets", id], queryFn: () => api.assets.get(id!), enabled: !!id });
  const { data: media } = useQuery({
    queryKey: ["media", { assetId: id }],
    queryFn: () => api.media.list({ assetId: id, pageSize: 24 }),
    enabled: !!id,
  });
  const { data: files } = useQuery({
    queryKey: ["files", { assetId: id }],
    queryFn: () => api.files.list({ assetId: id, pageSize: 50 }),
    enabled: !!id,
  });
  const { data: reports } = useQuery({
    queryKey: ["site-visit-reports", id],
    queryFn: () => api.reports.list(id!),
    enabled: !!id,
  });

  const createReport = useMutation({
    mutationFn: () =>
      api.reports.create(id!, {
        from: reportFrom || undefined,
        to: reportTo || undefined,
        notes: reportNotes || undefined,
      }),
    onSuccess: (report) => {
      queryClient.invalidateQueries({ queryKey: ["site-visit-reports", id] });
      window.open(api.reports.downloadUrl(report.id), "_blank");
      setReportNotes("");
    },
  });

  const removeReport = useMutation({
    mutationFn: (reportId: string) => api.reports.remove(reportId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["site-visit-reports", id] }),
  });

  if (!asset) return <p className="text-slate-500">Loading…</p>;

  return (
    <div>
      <button onClick={() => navigate(-1)} className="mb-4 text-sm text-brand-600 hover:underline">
        ← Back
      </button>

      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">{asset.name}</h1>
          {asset.assetType && <p className="text-sm text-slate-500">{asset.assetType.label}</p>}
          {asset.description && <p className="mt-1 text-sm">{asset.description}</p>}
          {asset.lat && asset.lon && (
            <a
              className="mt-1 inline-block text-xs text-brand-600 hover:underline"
              target="_blank"
              rel="noreferrer"
              href={`https://www.openstreetmap.org/?mlat=${asset.lat}&mlon=${asset.lon}#map=17/${asset.lat}/${asset.lon}`}
            >
              View on map
            </a>
          )}
        </div>
        {((media?.total ?? 0) > 0 || (files?.total ?? 0) > 0) && (
          <a
            href={api.assets.exportUrl(asset.id)}
            className="shrink-0 rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            Download all as zip
          </a>
        )}
      </div>

      <section className="mb-8 rounded-lg border border-slate-200 p-4 dark:border-slate-800">
        <h2 className="mb-3 text-sm font-semibold">Site visit report</h2>
        {isAdmin && (
          <>
            <p className="mb-3 text-xs text-slate-500">
              Generates a PDF of this asset's photos (optionally limited to a date range) with your notes on the
              cover page — handy to share after a site visit. Saved reports are kept below.
            </p>
            <div className="grid gap-2 sm:grid-cols-[1fr_1fr_2fr_auto] sm:items-end">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-500">From</label>
                <input
                  type="date"
                  value={reportFrom}
                  onChange={(e) => setReportFrom(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-500">To</label>
                <input
                  type="date"
                  value={reportTo}
                  onChange={(e) => setReportTo(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-500">Notes (optional)</label>
                <input
                  value={reportNotes}
                  onChange={(e) => setReportNotes(e.target.value)}
                  placeholder="Observations from the visit…"
                  className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <button
                onClick={() => createReport.mutate()}
                disabled={createReport.isPending}
                className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {createReport.isPending ? "Generating…" : "Generate PDF"}
              </button>
            </div>
          </>
        )}
        {reports?.length ? (
          <ul className={`space-y-2 text-sm ${isAdmin ? "mt-4" : ""}`}>
            {reports.map((r) => (
              <li
                key={r.id}
                className="flex items-center justify-between gap-2 rounded-md border border-slate-200 px-3 py-2 dark:border-slate-800"
              >
                <div>
                  <a href={api.reports.downloadUrl(r.id)} className="text-brand-600 hover:underline">
                    {r.title}
                  </a>
                  <p className="text-xs text-slate-500">
                    {r.photoCount} photo{r.photoCount === 1 ? "" : "s"} · generated {formatDateTime(r.createdAt)}
                    {r.createdBy ? ` by ${r.createdBy}` : ""}
                  </p>
                </div>
                {isAdmin && (
                  <button
                    onClick={() => removeReport.mutate(r.id)}
                    className="shrink-0 text-xs text-red-600 hover:underline"
                  >
                    Delete
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          !isAdmin && <p className="text-sm text-slate-500">No site visit reports yet.</p>
        )}
      </section>

      <section className="mb-8">
        <h2 className="mb-3 text-sm font-semibold text-slate-500">Media ({media?.total ?? 0})</h2>
        {media?.items.length ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {media.items.map((item) => (
              <MediaCard key={item.id} item={item} />
            ))}
          </div>
        ) : (
          <p className="text-sm text-slate-500">No media assigned to this asset yet.</p>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold text-slate-500">Files ({files?.total ?? 0})</h2>
        {files?.items.length ? (
          <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
            <table className="w-full text-sm">
              <thead className="bg-slate-100 text-left text-slate-500 dark:bg-slate-900">
                <tr>
                  <th className="px-3 py-2">Name</th>
                  <th className="px-3 py-2">Category</th>
                  <th className="px-3 py-2">Size</th>
                </tr>
              </thead>
              <tbody>
                {files.items.map((f) => (
                  <tr key={f.id} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="px-3 py-2">
                      <a href={api.files.downloadUrl(f.id)} className="text-brand-600 hover:underline">
                        {f.fileName}
                      </a>
                    </td>
                    <td className="px-3 py-2">{f.category}</td>
                    <td className="px-3 py-2">{formatBytes(f.fileSize)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-slate-500">No files assigned to this asset yet.</p>
        )}
      </section>
    </div>
  );
}
