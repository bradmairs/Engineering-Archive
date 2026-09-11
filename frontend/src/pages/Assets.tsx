import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";

const DEFAULT_ASSET_TYPES = [
  { key: "pump-station", label: "Pump Station", color: "#2563eb" },
  { key: "reservoir", label: "Reservoir", color: "#0891b2" },
  { key: "treatment-plant", label: "Treatment Plant", color: "#7c3aed" },
  { key: "pipeline", label: "Pipeline", color: "#ca8a04" },
  { key: "valve-chamber", label: "Valve Chamber", color: "#dc2626" },
  { key: "meter", label: "Meter", color: "#16a34a" },
  { key: "manhole", label: "Manhole / Pit", color: "#78716c" },
  { key: "bridge-culvert", label: "Bridge / Culvert", color: "#db2777" },
];

export default function Assets() {
  const queryClient = useQueryClient();
  const { data: assets } = useQuery({ queryKey: ["assets"], queryFn: () => api.assets.list() });
  const { data: assetTypes } = useQuery({ queryKey: ["asset-types"], queryFn: api.assetTypes.list });

  const [form, setForm] = useState({ name: "", assetTypeId: "", lat: "", lon: "", description: "" });

  const createAsset = useMutation({
    mutationFn: () =>
      api.assets.create({
        name: form.name,
        assetTypeId: form.assetTypeId || null,
        lat: form.lat ? Number(form.lat) : null,
        lon: form.lon ? Number(form.lon) : null,
        description: form.description || null,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["assets"] });
      setForm({ name: "", assetTypeId: "", lat: "", lon: "", description: "" });
    },
  });

  const seedTypes = useMutation({
    mutationFn: async () => {
      for (const t of DEFAULT_ASSET_TYPES) {
        await api.assetTypes.create(t).catch(() => undefined);
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["asset-types"] }),
  });

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div>
        <h1 className="mb-4 text-xl font-semibold">Assets</h1>
        <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
          <table className="w-full text-sm">
            <thead className="bg-slate-100 text-left text-slate-500 dark:bg-slate-900">
              <tr>
                <th className="px-3 py-2">Name</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Media</th>
                <th className="px-3 py-2">Files</th>
              </tr>
            </thead>
            <tbody>
              {assets?.map((a) => (
                <tr key={a.id} className="border-t border-slate-100 dark:border-slate-800">
                  <td className="px-3 py-2">
                    <Link to={`/assets/${a.id}`} className="text-brand-600 hover:underline">
                      {a.name}
                    </Link>
                  </td>
                  <td className="px-3 py-2">
                    {a.assetType && (
                      <span
                        className="rounded-full px-2 py-0.5 text-xs text-white"
                        style={{ backgroundColor: a.assetType.color ?? "#64748b" }}
                      >
                        {a.assetType.label}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">{a._count?.mediaItems ?? 0}</td>
                  <td className="px-3 py-2">{a._count?.fileDocuments ?? 0}</td>
                </tr>
              ))}
              {!assets?.length && (
                <tr>
                  <td colSpan={4} className="px-3 py-4 text-center text-slate-500">
                    No assets yet. Create one to start sorting your archive.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="space-y-6">
        <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
          <h2 className="mb-3 text-sm font-semibold">Add asset</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createAsset.mutate();
            }}
            className="space-y-2"
          >
            <input
              required
              placeholder="Name (matches folder name for auto-sort)"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
            <select
              value={form.assetTypeId}
              onChange={(e) => setForm({ ...form, assetTypeId: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
            >
              <option value="">No type</option>
              {assetTypes?.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
            <div className="flex gap-2">
              <input
                placeholder="Latitude"
                value={form.lat}
                onChange={(e) => setForm({ ...form, lat: e.target.value })}
                className="w-1/2 rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
              />
              <input
                placeholder="Longitude"
                value={form.lon}
                onChange={(e) => setForm({ ...form, lon: e.target.value })}
                className="w-1/2 rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
            <textarea
              placeholder="Description (optional)"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
            <button
              type="submit"
              disabled={createAsset.isPending}
              className="w-full rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
            >
              Create asset
            </button>
          </form>
        </div>

        {!assetTypes?.length && (
          <div className="rounded-lg border border-dashed border-slate-300 p-4 text-sm dark:border-slate-700">
            <p className="mb-2 text-slate-500">No asset types defined yet.</p>
            <button
              onClick={() => seedTypes.mutate()}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              Add common water utility types
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
