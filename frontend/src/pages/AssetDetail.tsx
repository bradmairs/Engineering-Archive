import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, apiErrorMessage } from "../api/client";
import type { Asset } from "../api/types";
import MediaCard from "../components/MediaCard";
import InspectionHistory from "../components/InspectionHistory";
import ObsidianNotes from "../components/ObsidianNotes";
import { useAuth } from "../lib/AuthContext";
import { formatBytes, formatDate, formatDateTime } from "../lib/format";

const INPUT =
  "w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900";

/** IDs of every asset nested (at any depth) under `rootId` — none of them can become its parent. */
function descendantIds(rootId: string, assets: Asset[]): Set<string> {
  const found = new Set<string>();
  const queue = [rootId];
  while (queue.length) {
    const current = queue.shift()!;
    for (const a of assets) {
      if (a.parentId === current && !found.has(a.id)) {
        found.add(a.id);
        queue.push(a.id);
      }
    }
  }
  return found;
}

function EditAssetForm({ asset, onDone }: { asset: Asset; onDone: (updated?: Asset) => void }) {
  const { data: assetTypes } = useQuery({ queryKey: ["asset-types"], queryFn: api.assetTypes.list });
  const { data: assets } = useQuery({ queryKey: ["assets"], queryFn: () => api.assets.list() });
  const [form, setForm] = useState({
    name: asset.name,
    assetTypeId: asset.assetTypeId ?? "",
    parentId: asset.parentId ?? "",
    lat: asset.lat?.toString() ?? "",
    lon: asset.lon?.toString() ?? "",
    address: asset.address ?? "",
    description: asset.description ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const excluded = assets ? descendantIds(asset.id, assets) : new Set<string>();
  const parentOptions = (assets ?? []).filter((a) => a.id !== asset.id && !excluded.has(a.id));

  const save = useMutation({
    mutationFn: () =>
      api.assets.update(asset.id, {
        name: form.name,
        assetTypeId: form.assetTypeId || null,
        parentId: form.parentId || null,
        lat: form.lat.trim() ? Number(form.lat) : null,
        lon: form.lon.trim() ? Number(form.lon) : null,
        address: form.address,
        description: form.description,
      }),
    onSuccess: (updated) => onDone(updated),
    onError: (err) => setError(apiErrorMessage(err, "Couldn't save the asset.")),
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        if (!form.lat.trim() !== !form.lon.trim()) {
          setError("Enter both latitude and longitude, or leave both empty.");
          return;
        }
        save.mutate();
      }}
      className="glass mb-6 space-y-3 rounded-lg p-4"
    >
      <h2 className="text-sm font-semibold">Edit asset</h2>
      {error && (
        <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/30 dark:text-red-400">
          {error}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-medium text-slate-500">Name</label>
          <input required value={form.name} onChange={set("name")} className={INPUT} />
          {form.name.trim() !== asset.name && (
            <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
              Renaming changes which NAS folder auto-sorts into this asset on future scans. Items already assigned
              stay assigned.
            </p>
          )}
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">Type</label>
          <select value={form.assetTypeId} onChange={set("assetTypeId")} className={INPUT}>
            <option value="">No type</option>
            {assetTypes?.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">Parent asset</label>
          <select value={form.parentId} onChange={set("parentId")} className={INPUT}>
            <option value="">No parent</option>
            {parentOptions.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">Latitude</label>
          <input inputMode="decimal" value={form.lat} onChange={set("lat")} placeholder="-37.8136" className={INPUT} />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">Longitude</label>
          <input inputMode="decimal" value={form.lon} onChange={set("lon")} placeholder="144.9631" className={INPUT} />
        </div>
        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-medium text-slate-500">Address</label>
          <input value={form.address} onChange={set("address")} className={INPUT} />
        </div>
        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-medium text-slate-500">Description</label>
          <textarea rows={3} value={form.description} onChange={set("description")} className={INPUT} />
        </div>
      </div>
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={save.isPending}
          className="rounded-full bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50 shadow-glow"
        >
          {save.isPending ? "Saving…" : "Save changes"}
        </button>
        <button
          type="button"
          onClick={() => onDone()}
          className="rounded-full border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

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
  const [editing, setEditing] = useState(false);

  const { data: asset, isError: assetFailed } = useQuery({ queryKey: ["assets", id], queryFn: () => api.assets.get(id!), enabled: !!id });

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
  const { data: siteDrawings } = useQuery({
    queryKey: ["drawings", { assetId: id }],
    queryFn: () => api.drawings.list({ assetId: id }),
    enabled: !!id,
  });
  const { data: typeDrawings } = useQuery({
    queryKey: ["drawings", { assetTypeId: asset?.assetTypeId }],
    queryFn: () => api.drawings.list({ assetTypeId: asset!.assetTypeId! }),
    enabled: !!asset?.assetTypeId,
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
    onError: (err) => window.alert(apiErrorMessage(err, "Couldn't save — check that this is valid GeoJSON.")),
  });

  const deleteAsset = useMutation({
    mutationFn: () => api.assets.remove(id!),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["assets"] });
      navigate("/assets");
    },
  });

  if (assetFailed) return <p className="text-slate-500">This asset isn't in the archive. It may have been deleted (check the Trash).</p>;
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

      {editing && (
        <EditAssetForm
          asset={asset}
          onDone={(updated) => {
            setEditing(false);
            if (updated) {
              queryClient.setQueryData(["assets", id], updated);
              queryClient.invalidateQueries({ queryKey: ["assets"], exact: true });
            }
          }}
        />
      )}

      <div className={`mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between ${editing ? "hidden" : ""}`}>
        <div>
          <h1 className="text-xl font-semibold">{asset.name}</h1>
          {asset.assetType && <p className="text-sm text-slate-500">{asset.assetType.label}</p>}
          {asset.parent && (
            <p className="text-sm text-slate-500">
              Part of{" "}
              <Link to={`/assets/${asset.parent.id}`} className="text-brand-600 hover:underline">
                {asset.parent.name}
              </Link>
            </p>
          )}
          {asset.address && <p className="mt-1 text-sm text-slate-500">{asset.address}</p>}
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
        <div className="flex shrink-0 flex-wrap gap-2">
          {isAdmin && (
            <Link to={`/upload?assetId=${asset.id}`} className="btn-primary">
              Add photos
            </Link>
          )}
          <Link to={`/assets/labels?id=${asset.id}`} className="btn-secondary">
            QR label
          </Link>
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
              onClick={() => setEditing(true)}
              className="rounded-full border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              Edit details
            </button>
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

      <section className="glass mb-8 rounded-lg p-4">
        <h2 className="mb-3 text-sm font-semibold">Inspections</h2>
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
          <div className="mb-4 flex flex-wrap items-end gap-2">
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
          </div>
        )}
        <InspectionHistory assetId={asset.id} />
      </section>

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
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-500">Media ({media?.total ?? 0})</h2>
          {(media?.total ?? 0) > 1 && (
            <Link to={`/compare?assetId=${asset.id}`} className="text-xs text-brand-600 hover:underline">
              Before and after
            </Link>
          )}
        </div>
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

      <section className="mt-8">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-500">
            Drawings ({new Set([...(siteDrawings ?? []), ...(typeDrawings ?? [])].map((d) => d.id)).size})
          </h2>
          <Link to={`/drawings?assetId=${asset.id}`} className="text-xs text-brand-600 hover:underline">
            Open in Drawings
          </Link>
        </div>
        {siteDrawings?.length || typeDrawings?.length ? (
          <ul className="glass divide-y divide-slate-100 rounded-lg text-sm dark:divide-slate-800">
            {[
              ...(siteDrawings ?? []).map((d) => ({ d, why: "this asset" })),
              ...(typeDrawings ?? [])
                .filter((d) => !siteDrawings?.some((s) => s.id === d.id))
                .map((d) => ({ d, why: `all ${asset.assetType?.label ?? "assets of this type"}` })),
            ].map(({ d, why }) => (
              <li key={d.id} className="flex items-center justify-between gap-2 px-3 py-2">
                <span className="min-w-0">
                  {d.drawingNumber && <span className="mr-2 font-mono text-xs text-slate-500">{d.drawingNumber}</span>}
                  <Link to={`/drawings/${d.id}`} className="text-brand-600 hover:underline">
                    {d.title}
                  </Link>
                  {d.revision && <span className="text-xs text-slate-500"> · Rev {d.revision}</span>}
                </span>
                <span className="shrink-0 text-xs text-slate-400">for {why}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">No drawings for this asset or its type yet.</p>
        )}
      </section>

      <div className="mt-8">
        <ObsidianNotes assetId={asset.id} />
      </div>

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
