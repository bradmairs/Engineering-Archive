import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api/client";
import NewAssetInline from "./NewAssetInline";

const INPUT = "w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900";
const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

/** Checkbox lists of asset types and assets (filterable, with "+ New asset"), for linking drawings in bulk. */
export default function AssetLinkPicker({
  typeIds,
  assetIds,
  onChange,
}: {
  typeIds: string[];
  assetIds: string[];
  onChange: (next: { typeIds: string[]; assetIds: string[] }) => void;
}) {
  const { data: assetTypes } = useQuery({ queryKey: ["asset-types"], queryFn: api.assetTypes.list });
  const { data: assets } = useQuery({ queryKey: ["assets"], queryFn: () => api.assets.list() });
  const [filter, setFilter] = useState("");
  const visible = (assets ?? []).filter(
    (a) => assetIds.includes(a.id) || a.name.toLowerCase().includes(filter.trim().toLowerCase()),
  );

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Asset types</h3>
        <div className="max-h-48 space-y-1 overflow-y-auto pr-1">
          {assetTypes?.map((t) => (
            <label key={t.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={typeIds.includes(t.id)} onChange={() => onChange({ typeIds: toggle(typeIds, t.id), assetIds })} />
              <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: t.color ?? "#64748b" }} />
              {t.label}
            </label>
          ))}
          {!assetTypes?.length && <p className="text-sm text-slate-500">No asset types yet.</p>}
        </div>
      </div>
      <div>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Assets</h3>
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter assets…" className={`${INPUT} mb-2`} />
        <div className="max-h-48 space-y-1 overflow-y-auto pr-1">
          {visible.map((a) => (
            <label key={a.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={assetIds.includes(a.id)} onChange={() => onChange({ typeIds, assetIds: toggle(assetIds, a.id) })} />
              {a.name}
            </label>
          ))}
          {!visible.length && <p className="text-sm text-slate-500">No matching assets.</p>}
        </div>
        <div className="mt-2">
          <NewAssetInline onCreated={(a) => onChange({ typeIds, assetIds: [...assetIds, a.id] })} />
        </div>
      </div>
    </div>
  );
}
