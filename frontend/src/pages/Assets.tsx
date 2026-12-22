import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import type { Asset } from "../api/types";
import { useAuth } from "../lib/AuthContext";

const DEFAULT_ASSET_TYPES = [
  // Water supply / distribution (blue family)
  { key: "water-treatment-plant", label: "Water Treatment Plant", color: "#1d4ed8" },
  { key: "dam", label: "Dam", color: "#1e40af" },
  { key: "reservoir", label: "Reservoir / Storage Tank", color: "#0284c7" },
  { key: "elevated-tank", label: "Water Tower / Elevated Tank", color: "#0ea5e9" },
  { key: "pump-station-water", label: "Pump Station (Water)", color: "#2563eb" },
  { key: "booster-station", label: "Booster Pump Station", color: "#3b82f6" },
  { key: "bore-well", label: "Bore / Well", color: "#0369a1" },
  { key: "intake-structure", label: "Intake Structure", color: "#0891b2" },
  { key: "valve-chamber", label: "Valve Chamber", color: "#06b6d4" },
  { key: "air-valve", label: "Air Valve", color: "#38bdf8" },
  { key: "scour-valve", label: "Scour Valve / Washout", color: "#075985" },
  { key: "fire-hydrant", label: "Fire Hydrant", color: "#dc2626" },
  { key: "meter", label: "Water Meter", color: "#0e7490" },
  { key: "backflow-device", label: "Backflow Prevention Device", color: "#155e75" },
  { key: "dosing-station", label: "Chlorination / Dosing Station", color: "#0c4a6e" },

  // Wastewater / sewer (amber/brown family)
  { key: "wastewater-treatment-plant", label: "Wastewater Treatment Plant", color: "#92400e" },
  { key: "pump-station-sewer", label: "Pump Station (Sewer)", color: "#b45309" },
  { key: "manhole", label: "Manhole / Access Chamber", color: "#78350f" },
  { key: "odor-control", label: "Odor Control Unit", color: "#a16207" },
  { key: "screening-grit", label: "Screening / Grit Chamber", color: "#854d0e" },
  { key: "sludge-facility", label: "Sludge Handling Facility", color: "#713f12" },

  // Stormwater (teal/green family)
  { key: "detention-basin", label: "Stormwater Detention Basin", color: "#0f766e" },
  { key: "stormwater-outlet", label: "Stormwater Outlet / Headwall", color: "#0d9488" },
  { key: "weir", label: "Weir", color: "#14b8a6" },
  { key: "gpt", label: "Gross Pollutant Trap", color: "#059669" },

  // General infrastructure (purple/gray family)
  { key: "pipeline", label: "Pipeline / Main", color: "#64748b" },
  { key: "bridge-culvert", label: "Bridge / Culvert", color: "#78716c" },
  { key: "scada", label: "SCADA / Telemetry Site", color: "#7c3aed" },
  { key: "generator", label: "Generator / Backup Power", color: "#6d28d9" },
];

/** A colour swatch that saves once the picker closes (the native `change` event), not on every drag movement. */
function TypeColorInput({ color, label, onSave }: { color: string; label: string; onSave: (color: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    input.value = color;
    const handle = () => {
      if (input.value.toLowerCase() !== color.toLowerCase()) onSaveRef.current(input.value);
    };
    input.addEventListener("change", handle);
    return () => input.removeEventListener("change", handle);
  }, [color]);

  return (
    <input
      ref={ref}
      type="color"
      defaultValue={color}
      title={`Change colour for ${label}`}
      aria-label={`Colour for ${label}`}
      className="h-5 w-5 shrink-0 cursor-pointer rounded-full border-0 bg-transparent p-0"
    />
  );
}

/** Groups a flat asset list into a tree by parentId. Assets whose declared parent isn't in the list (or is missing) become roots. */
function buildTree(assets: Asset[]): Map<string | null, Asset[]> {
  const validIds = new Set(assets.map((a) => a.id));
  const byParent = new Map<string | null, Asset[]>();
  for (const asset of assets) {
    const parentKey = asset.parentId && validIds.has(asset.parentId) ? asset.parentId : null;
    const list = byParent.get(parentKey) ?? [];
    list.push(asset);
    byParent.set(parentKey, list);
  }
  return byParent;
}

function AssetTreeRows({
  parentId,
  depth,
  tree,
  assets,
  onSetParent,
  canEdit,
}: {
  parentId: string | null;
  depth: number;
  tree: Map<string | null, Asset[]>;
  assets: Asset[];
  onSetParent: (id: string, parentId: string | null) => void;
  canEdit: boolean;
}) {
  const children = tree.get(parentId) ?? [];
  if (!children.length) return null;

  return (
    <>
      {children.map((a) => (
        <Fragment key={a.id}>
          <tr className="border-t border-slate-100 dark:border-slate-800">
            <td className="whitespace-nowrap px-3 py-2">
              <span style={{ paddingLeft: depth * 20 }} className="inline-flex items-center gap-1">
                {depth > 0 && <span className="text-slate-300 dark:text-slate-700">└</span>}
                <Link to={`/assets/${a.id}`} className="text-brand-600 hover:underline">
                  {a.name}
                </Link>
              </span>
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
            <td className="px-3 py-2">
              <select
                value={a.parentId ?? ""}
                disabled={!canEdit}
                onChange={(e) => onSetParent(a.id, e.target.value || null)}
                className="rounded-md border border-slate-300 px-1.5 py-1 text-xs disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="">No parent</option>
                {assets
                  .filter((candidate) => candidate.id !== a.id)
                  .map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.name}
                    </option>
                  ))}
              </select>
            </td>
          </tr>
          <AssetTreeRows
            parentId={a.id}
            depth={depth + 1}
            tree={tree}
            assets={assets}
            onSetParent={onSetParent}
            canEdit={canEdit}
          />
        </Fragment>
      ))}
    </>
  );
}

export default function Assets() {
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const { data: assets } = useQuery({ queryKey: ["assets"], queryFn: () => api.assets.list() });
  const { data: assetTypes } = useQuery({ queryKey: ["asset-types"], queryFn: api.assetTypes.list });

  const [form, setForm] = useState({ name: "", assetTypeId: "", parentId: "", lat: "", lon: "", description: "" });

  const createAsset = useMutation({
    mutationFn: () =>
      api.assets.create({
        name: form.name,
        assetTypeId: form.assetTypeId || null,
        parentId: form.parentId || null,
        lat: form.lat ? Number(form.lat) : null,
        lon: form.lon ? Number(form.lon) : null,
        description: form.description || null,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["assets"] });
      setForm({ name: "", assetTypeId: "", parentId: "", lat: "", lon: "", description: "" });
    },
  });

  const setParent = useMutation({
    mutationFn: (vars: { id: string; parentId: string | null }) =>
      api.assets.update(vars.id, { parentId: vars.parentId }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["assets"] }),
  });

  const importCsv = useMutation({
    mutationFn: (file: File) => api.assets.importCsv(file),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["assets"] }),
  });

  const tree = assets ? buildTree(assets) : new Map<string | null, Asset[]>();

  const seedTypes = useMutation({
    mutationFn: async () => {
      for (const t of DEFAULT_ASSET_TYPES) {
        await api.assetTypes.create(t).catch(() => undefined);
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["asset-types"] }),
  });

  const updateType = useMutation({
    mutationFn: (vars: { id: string; label?: string; color?: string }) =>
      api.assetTypes.update(vars.id, { label: vars.label, color: vars.color }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["asset-types"] });
      queryClient.invalidateQueries({ queryKey: ["assets"] });
    },
  });

  const removeType = useMutation({
    mutationFn: (id: string) => api.assetTypes.remove(id),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["asset-types"] });
      queryClient.invalidateQueries({ queryKey: ["assets"] });
      if (result.unassignedCount > 0) {
        window.alert(`Removed. ${result.unassignedCount} asset(s) no longer have a type set.`);
      }
    },
  });

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="min-w-0">
        <div className="mb-4 flex items-center justify-between">
          <h1 className="text-xl font-semibold">Assets</h1>
          <div className="flex items-center gap-3 text-sm">
            {isAdmin && (
              <label className="cursor-pointer text-brand-600 hover:underline">
                Import CSV
                <input
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) importCsv.mutate(file);
                  }}
                />
              </label>
            )}
            <a href={api.assets.exportCsvUrl()} className="text-brand-600 hover:underline">
              Export CSV
            </a>
            <Link to="/assets/labels" className="text-brand-600 hover:underline">
              QR labels
            </Link>
          </div>
        </div>
        {importCsv.data && (
          <div className="mb-4 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-900">
            <p className="font-medium">
              Imported: {importCsv.data.created} created, {importCsv.data.updated} updated.
            </p>
            {importCsv.data.warnings.length > 0 && (
              <ul className="mt-1 list-inside list-disc text-amber-700 dark:text-amber-400">
                {importCsv.data.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        <div className="glass overflow-x-auto rounded-lg">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-slate-100 text-left text-slate-500 dark:bg-slate-900">
              <tr>
                <th className="px-3 py-2">Name</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Media</th>
                <th className="px-3 py-2">Files</th>
                <th className="px-3 py-2">Parent</th>
              </tr>
            </thead>
            <tbody>
              {assets && (
                <AssetTreeRows
                  parentId={null}
                  depth={0}
                  tree={tree}
                  assets={assets}
                  onSetParent={(id, parentId) => setParent.mutate({ id, parentId })}
                  canEdit={isAdmin}
                />
              )}
              {!assets?.length && (
                <tr>
                  <td colSpan={5} className="px-3 py-4 text-center text-slate-500">
                    No assets yet. Create one to start sorting your archive.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {isAdmin && (
      <div className="space-y-6">
        <div className="glass rounded-lg p-4">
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
            <select
              value={form.parentId}
              onChange={(e) => setForm({ ...form, parentId: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
            >
              <option value="">No parent asset</option>
              {assets?.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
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
              className="w-full rounded-full bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50 shadow-glow"
            >
              Create asset
            </button>
          </form>
        </div>

        <div className="rounded-lg border border-dashed border-slate-300 p-4 text-sm dark:border-slate-700">
          <p className="mb-2 text-slate-500">
            {assetTypes?.length
              ? "Missing a type? Re-running this only adds ones you don't already have."
              : "No asset types defined yet."}
          </p>
          <button
            onClick={() => seedTypes.mutate()}
            disabled={seedTypes.isPending}
            className="rounded-full border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            Add water engineering asset types
          </button>
        </div>

        {!!assetTypes?.length && (
          <div className="glass rounded-lg p-4">
            <h2 className="mb-3 text-sm font-semibold">Manage types</h2>
            <ul className="space-y-1">
              {assetTypes.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2 text-sm">
                  <span className="flex items-center gap-2 truncate">
                    <TypeColorInput
                      color={t.color ?? "#64748b"}
                      label={t.label}
                      onSave={(color) => updateType.mutate({ id: t.id, color })}
                    />
                    <span className="truncate">{t.label}</span>
                  </span>
                  <span className="flex shrink-0 gap-2">
                    <button
                      onClick={() => {
                        const label = window.prompt("Rename asset type", t.label);
                        if (label && label.trim() && label.trim() !== t.label) {
                          updateType.mutate({ id: t.id, label: label.trim() });
                        }
                      }}
                      className="text-xs text-brand-600 hover:underline"
                    >
                      Rename
                    </button>
                    <button
                      onClick={() => {
                        if (window.confirm(`Delete asset type "${t.label}"? Assets using it will become untyped.`)) {
                          removeType.mutate(t.id);
                        }
                      }}
                      className="text-xs text-red-600 hover:underline"
                    >
                      Delete
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      )}
    </div>
  );
}
