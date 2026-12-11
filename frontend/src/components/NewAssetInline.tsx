import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, apiErrorMessage } from "../api/client";
import type { Asset } from "../api/types";

const INPUT = "w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900";

/** "+ New asset" link that opens a small name/type form and creates the asset, like File Review's. */
export default function NewAssetInline({ onCreated }: { onCreated: (asset: Asset) => void }) {
  const queryClient = useQueryClient();
  const { data: assetTypes } = useQuery({ queryKey: ["asset-types"], queryFn: api.assetTypes.list });
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [typeId, setTypeId] = useState("");
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () => api.assets.create({ name: name.trim(), assetTypeId: typeId || null }),
    onSuccess: (asset) => {
      queryClient.invalidateQueries({ queryKey: ["assets"] });
      onCreated(asset);
      setOpen(false);
      setName("");
      setTypeId("");
      setError(null);
    },
    onError: (err) => setError(apiErrorMessage(err, "Couldn't create the asset.")),
  });

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs text-brand-600 hover:underline">
        + New asset
      </button>
    );
  }

  return (
    <div className="space-y-2 rounded-md border border-slate-200 p-2 dark:border-slate-700">
      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            if (name.trim()) create.mutate();
          }
        }}
        placeholder="New asset name (matches its NAS folder for auto-sort)"
        className={INPUT}
      />
      <select value={typeId} onChange={(e) => setTypeId(e.target.value)} className={INPUT}>
        <option value="">No type</option>
        {assetTypes?.map((t) => (
          <option key={t.id} value={t.id}>
            {t.label}
          </option>
        ))}
      </select>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => create.mutate()}
          disabled={!name.trim() || create.isPending}
          className="rounded-full bg-brand-600 px-3 py-1 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {create.isPending ? "Creating…" : "Create asset"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-xs text-slate-500 hover:underline">
          Cancel
        </button>
      </div>
    </div>
  );
}
