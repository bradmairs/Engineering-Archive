import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import AssetTimeline from "../components/AssetTimeline";
import DefectsPanel from "../components/DefectsPanel";
import FileThumb from "../components/FileThumb";
import MediaCard from "../components/MediaCard";
import { useAuth } from "../lib/AuthContext";
import { formatBytes, formatDate, formatDateTime } from "../lib/format";

export default function AssetDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const [reportFrom, setReportFrom] = useState("");
  const [reportTo, setReportTo] = useState("");
  const [reportNotes, setReportNotes] = useState("");
  const [intervalDays, setIntervalDays] = useState("");
  const [serviceArea, setServiceArea] = useState("");

  const { data: asset } = useQuery({ queryKey: ["assets", id], queryFn: () => api.assets.get(id!), enabled: !!id });

  useEffect(() => {
    setIntervalDays(asset?.inspectionIntervalDays ? String(asset.inspectionIntervalDays) : "");
    setServiceArea(asset?.serviceAreaGeoJson ?? "");
  }, [asset?.id, asset?.inspectionIntervalDays, asset?.serviceAreaGeoJson]);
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

  const { data: shareLinks } = useQuery({
    queryKey: ["share-links", "asset", id],
    queryFn: () => api.shareLinks.list({ assetId: id }),
    enabled: !!id && isAdmin,
  });

  const createShareLink = useMutation({
    mutationFn: () => api.shareLinks.create({ kind: "asset", assetId: id!, expiresInDays: 14 }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["share-links", "asset", id] }),
  });

  const revokeShareLink = useMutation({
    mutationFn: (linkId: string) => api.shareLinks.remove(linkId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["share-links", "asset", id] }),
  });

  const shareReport = useMutation({
    mutationFn: (reportId: string) => api.shareLinks.create({ kind: "report", reportId, expiresInDays: 14 }),
    onSuccess: (link) => {
      navigator.clipboard?.writeText(link.url).catch(() => undefined);
      window.prompt("Share link copied to clipboard (also shown below) — expires in 14 days:", link.url);
    },
  });

  const markInspected = useMutation({
    mutationFn: () => api.assets.markInspected(id!),
    onSuccess: (updated) => queryClient.setQueryData(["assets", id], (prev: typeof asset) => ({ ...prev, ...updated })),
  });

  const saveMaintenance = useMutation({
    mutationFn: () =>
      api.assets.update(id!, {
        inspectionIntervalDays: intervalDays.trim() ? Number(intervalDays) : null,
      }),
    onSuccess: (updated) => queryClient.setQueryData(["assets", id], (prev: typeof asset) => ({ ...prev, ...updated })),
  });

  const saveServiceArea = useMutation({
    mutationFn: () => api.assets.update(id!, { serviceAreaGeoJson: serviceArea.trim() || null }),
    onSuccess: (updated) => queryClient.setQueryData(["assets", id], (prev: typeof asset) => ({ ...prev, ...updated })),
    onError: () => window.alert("Couldn't save — check that this is valid GeoJSON."),
  });

  const deleteAsset = useMutation({
    mutationFn: () => api.assets.remove(id!),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["assets"] });
      navigate("/assets");
    },
  });

  if (!asset) return <p className="text-slate-500">Loading…</p>;

  const dueAt = asset.inspectionIntervalDays
    ? new Date(
        new Date(asset.lastInspectedAt ?? asset.createdAt).getTime() +
          asset.inspectionIntervalDays * 24 * 60 * 60 * 1000,
      )
    : null;
  const overdue = dueAt ? dueAt < new Date() : false;

  return (
    <div>
      <button onClick={() => navigate(-1)} className="mb-4 text-sm text-brand-600 hover:underline">
        ← Back
      </button>

      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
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
        <div className="flex shrink-0 gap-2">
          {((media?.total ?? 0) > 0 || (files?.total ?? 0) > 0) && (
            <a
              href={api.assets.exportUrl(asset.id)}
              className="rounded-full border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              Download all as zip
            </a>
          )}
          {isAdmin && (
            <button
              onClick={() => {
                if (window.confirm(`Move "${asset.name}" to Trash? Its media/files stay assigned and can be restored.`)) {
                  deleteAsset.mutate();
                }
              }}
              className="rounded-md border border-red-300 px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 dark:border-red-900 dark:hover:bg-red-950/30"
            >
              Delete asset
            </button>
          )}
        </div>
      </div>

      <div className="mb-8 grid gap-4 lg:grid-cols-[1fr_380px]">
        <section className="glass rounded-lg p-4">
          <h2 className="mb-3 text-sm font-semibold">Timeline</h2>
          <div className="max-h-[32rem] overflow-y-auto pr-1">
            <AssetTimeline assetId={asset.id} />
          </div>
        </section>
        <div>
          <DefectsPanel assetId={asset.id} />
        </div>
      </div>

      <section className="glass mb-8 rounded-lg p-4">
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
                className="rounded-full bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50 shadow-glow"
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
                  <div className="flex shrink-0 gap-3">
                    <button
                      onClick={() => shareReport.mutate(r.id)}
                      className="text-xs text-brand-600 hover:underline"
                    >
                      Share
                    </button>
                    <button
                      onClick={() => removeReport.mutate(r.id)}
                      className="text-xs text-red-600 hover:underline"
                    >
                      Delete
                    </button>
                  </div>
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
          <div className="glass overflow-x-auto rounded-lg">
            <table className="w-full min-w-[480px] text-sm">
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
                      <div className="flex items-center gap-2">
                        <FileThumb id={f.id} fileName={f.fileName} category={f.category} className="h-10 w-10" />
                        <a href={api.files.downloadUrl(f.id)} className="text-brand-600 hover:underline">
                          {f.fileName}
                        </a>
                      </div>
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

      <section className="glass mt-8 rounded-lg p-4">
        <h2 className="mb-3 text-sm font-semibold">Maintenance</h2>
        {asset.inspectionIntervalDays ? (
          <p className="mb-3 text-sm">
            Inspect every {asset.inspectionIntervalDays} days — next due{" "}
            <span className={overdue ? "font-medium text-red-600" : ""}>{formatDate(dueAt!.toISOString())}</span>
            {overdue && " (overdue)"}.
            {asset.lastInspectedAt && (
              <span className="text-slate-500"> Last inspected {formatDate(asset.lastInspectedAt)}.</span>
            )}
          </p>
        ) : (
          <p className="mb-3 text-sm text-slate-500">No inspection schedule set for this asset.</p>
        )}
        {isAdmin && (
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">Inspect every (days)</label>
              <input
                type="number"
                min={1}
                value={intervalDays}
                onChange={(e) => setIntervalDays(e.target.value)}
                placeholder="e.g. 180"
                className="w-32 rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
            <button
              onClick={() => saveMaintenance.mutate()}
              disabled={saveMaintenance.isPending}
              className="rounded-full border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              Save
            </button>
            {asset.inspectionIntervalDays && (
              <button
                onClick={() => markInspected.mutate()}
                disabled={markInspected.isPending}
                className="rounded-full bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50 shadow-glow"
              >
                Mark inspected today
              </button>
            )}
          </div>
        )}
      </section>

      {isAdmin && (
        <section className="glass mt-8 rounded-lg p-4">
          <h2 className="mb-3 text-sm font-semibold">Service area</h2>
          <p className="mb-3 text-xs text-slate-500">
            Optional coverage/service-area polygon, as raw GeoJSON (a Feature or Geometry object) — shown as an
            overlay for this asset on the Map page.
          </p>
          <textarea
            value={serviceArea}
            onChange={(e) => setServiceArea(e.target.value)}
            placeholder='{"type":"Polygon","coordinates":[[[151.20,-33.87],...]]}'
            rows={4}
            className="w-full rounded-md border border-slate-300 px-2 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
          />
          <button
            onClick={() => saveServiceArea.mutate()}
            disabled={saveServiceArea.isPending}
            className="mt-2 rounded-full border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            Save
          </button>
        </section>
      )}

      {isAdmin && (
        <section className="glass mt-8 rounded-lg p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Share links</h2>
            <button
              onClick={() => createShareLink.mutate()}
              disabled={createShareLink.isPending}
              className="text-xs text-brand-600 hover:underline"
            >
              + Create share link
            </button>
          </div>
          <p className="mb-3 text-xs text-slate-500">
            Gives anyone with the link read-only access to this asset's media/files for 14 days — no login needed.
            Handy for sharing with a contractor or client.
          </p>
          {shareLinks?.length ? (
            <ul className="space-y-2 text-sm">
              {shareLinks.map((link) => (
                <li
                  key={link.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-slate-200 px-3 py-2 dark:border-slate-800"
                >
                  <div className="min-w-0">
                    <button
                      onClick={() => navigator.clipboard?.writeText(link.url)}
                      className="truncate text-left text-brand-600 hover:underline"
                      title="Click to copy"
                    >
                      {link.url}
                    </button>
                    <p className="text-xs text-slate-500">
                      {link.expired ? "Expired" : `Expires ${formatDateTime(link.expiresAt)}`}
                      {link.createdBy ? ` · created by ${link.createdBy}` : ""}
                    </p>
                  </div>
                  <button
                    onClick={() => revokeShareLink.mutate(link.id)}
                    className="shrink-0 text-xs text-red-600 hover:underline"
                  >
                    Revoke
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">No share links yet.</p>
          )}
        </section>
      )}
    </div>
  );
}
