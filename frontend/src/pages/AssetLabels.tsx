import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import QrCode from "../components/QrCode";

const SIZES = {
  small: { label: "Small (3 across)", grid: "grid-cols-3", qr: "h-24 w-24", name: "text-xs" },
  medium: { label: "Medium (2 across)", grid: "grid-cols-2", qr: "h-36 w-36", name: "text-base" },
  large: { label: "Large (1 across)", grid: "grid-cols-1", qr: "h-64 w-64", name: "text-2xl" },
};

/** Printable QR labels: scanning one on site opens that asset's page. */
export default function AssetLabels() {
  const [params] = useSearchParams();
  const only = params.get("id");
  const { data: assets } = useQuery({ queryKey: ["assets"], queryFn: () => api.assets.list() });
  const { data: types } = useQuery({ queryKey: ["asset-types"], queryFn: api.assetTypes.list });
  const [typeId, setTypeId] = useState("");
  const [search, setSearch] = useState("");
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [size, setSize] = useState<keyof typeof SIZES>(only ? "large" : "medium");

  const shown = useMemo(
    () =>
      (assets ?? []).filter(
        (a) => (!only || a.id === only) && (!typeId || a.assetTypeId === typeId) && a.name.toLowerCase().includes(search.trim().toLowerCase()),
      ),
    [assets, only, typeId, search],
  );
  const chosen = shown.filter((a) => !skipped.has(a.id));
  const localOnly = ["localhost", "127.0.0.1"].includes(window.location.hostname);
  const s = SIZES[size];

  return (
    <div>
      <div className="space-y-4 print:hidden">
        <Link to={only ? `/assets/${only}` : "/assets"} className="inline-block text-sm text-brand-600 hover:underline">
          ← {only ? "Asset" : "Assets"}
        </Link>
        <h1 className="text-xl font-semibold">QR labels</h1>
        <p className="text-sm text-slate-500">
          Print these and fix them to each asset. Scanning one with a phone camera opens the asset here (after signing in): its photos,
          drawings and inspections.
        </p>
        <p className={`text-sm ${localOnly ? "text-red-600" : "text-slate-500"}`}>
          Labels point to <strong>{window.location.origin}</strong>.{" "}
          {localOnly
            ? "Phones can't reach that. Open this page at the address you use on your phone, then print."
            : "Before printing many, check that address works from your phone and won't change."}
        </p>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {!only && (
            <>
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Find an asset"
                aria-label="Find an asset"
                className="rounded-md border border-slate-300 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-900"
              />
              <select
                value={typeId}
                onChange={(e) => setTypeId(e.target.value)}
                aria-label="Asset type"
                className="rounded-md border border-slate-300 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="">All types</option>
                {types?.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </>
          )}
          <select
            value={size}
            onChange={(e) => setSize(e.target.value as keyof typeof SIZES)}
            aria-label="Label size"
            className="rounded-md border border-slate-300 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-900"
          >
            {Object.entries(SIZES).map(([key, v]) => (
              <option key={key} value={key}>
                {v.label}
              </option>
            ))}
          </select>
          <button onClick={() => window.print()} disabled={!chosen.length} className="btn-primary">
            Print {chosen.length} label{chosen.length === 1 ? "" : "s"}
          </button>
        </div>
        {!only && <p className="text-xs text-slate-500">Tap a label to leave it out.</p>}
      </div>
      <div className={`mt-4 grid gap-3 print:mt-0 print:text-black ${s.grid}`}>
        {shown.map((a) => (
          <button
            key={a.id}
            type="button"
            aria-pressed={!skipped.has(a.id)}
            onClick={() =>
              setSkipped((prev) => {
                const next = new Set(prev);
                if (!next.delete(a.id)) next.add(a.id);
                return next;
              })
            }
            className={`flex min-w-0 break-inside-avoid flex-col items-center gap-1 rounded-lg border border-slate-300 bg-white p-3 text-center text-black ${skipped.has(a.id) ? "opacity-30 print:hidden" : ""}`}
          >
            <QrCode text={`${window.location.origin}/assets/${a.id}`} label={`QR code for ${a.name}`} className={`max-w-full ${s.qr}`} />
            <span className={`w-full break-words font-semibold ${s.name}`}>{a.name}</span>
            {a.assetType && <span className="text-xs text-slate-600">{a.assetType.label}</span>}
          </button>
        ))}
      </div>
      {assets && !shown.length && <p className="mt-4 text-sm text-slate-500">No assets match.</p>}
    </div>
  );
}
