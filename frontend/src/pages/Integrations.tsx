import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api/client";
import type { ApiKeyCreated } from "../api/types";
import { formatDateTime } from "../lib/format";

export default function Integrations() {
  const queryClient = useQueryClient();
  const { data: keys } = useQuery({ queryKey: ["api-keys"], queryFn: api.apiKeys.list });

  const [label, setLabel] = useState("");
  const [scopes, setScopes] = useState({ read: true, write: false, sync: false });
  const [justCreated, setJustCreated] = useState<ApiKeyCreated | null>(null);

  const create = useMutation({
    mutationFn: () =>
      api.apiKeys.create({
        label,
        scopes: (["read", "write", "sync"] as const).filter((s) => scopes[s]),
      }),
    onSuccess: (key) => {
      setJustCreated(key);
      setLabel("");
      queryClient.invalidateQueries({ queryKey: ["api-keys"] });
    },
  });

  const revoke = useMutation({
    mutationFn: (id: string) => api.apiKeys.revoke(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["api-keys"] }),
  });

  const origin = window.location.origin;

  return (
    <div className="space-y-8">
      <h1 className="text-xl font-semibold">Integrations</h1>

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-4">
          <div className="glass overflow-x-auto rounded-lg">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-slate-100 text-left text-slate-500 dark:bg-slate-900">
                <tr>
                  <th className="px-3 py-2">Label</th>
                  <th className="px-3 py-2">Key</th>
                  <th className="px-3 py-2">Scopes</th>
                  <th className="px-3 py-2">Created</th>
                  <th className="px-3 py-2">Last used</th>
                  <th className="px-3 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {keys?.map((k) => (
                  <tr key={k.id} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="px-3 py-2">{k.label}</td>
                    <td className="px-3 py-2 font-mono text-xs">{k.keyPrefix}</td>
                    <td className="px-3 py-2">{k.scopes}</td>
                    <td className="px-3 py-2">{formatDateTime(k.createdAt)}</td>
                    <td className="px-3 py-2">{k.lastUsedAt ? formatDateTime(k.lastUsedAt) : "Never"}</td>
                    <td className="px-3 py-2 text-right">
                      {k.revokedAt ? (
                        <span className="text-xs text-red-500">Revoked</span>
                      ) : (
                        <button
                          onClick={() => revoke.mutate(k.id)}
                          className="text-xs text-red-600 hover:underline"
                        >
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {!keys?.length && (
                  <tr>
                    <td colSpan={6} className="px-3 py-4 text-center text-slate-500">
                      No API keys yet. Create one to connect SirisAI or the APD project management app.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {justCreated && (
            <div className="rounded-lg border border-amber-400 bg-amber-50 p-4 text-sm dark:border-amber-600 dark:bg-amber-950">
              <p className="mb-2 font-medium">
                Key created — copy it now, it won't be shown again.
              </p>
              <div className="flex items-center gap-2">
                <code className="flex-1 overflow-x-auto rounded bg-white px-2 py-1 font-mono text-xs dark:bg-slate-900">
                  {justCreated.key}
                </code>
                <button
                  onClick={() => navigator.clipboard?.writeText(justCreated.key)}
                  className="rounded-md border border-slate-300 px-2 py-1 text-xs hover:bg-white dark:border-slate-700"
                >
                  Copy
                </button>
              </div>
              <button
                onClick={() => setJustCreated(null)}
                className="mt-2 text-xs text-slate-500 hover:underline"
              >
                Dismiss
              </button>
            </div>
          )}

          <div className="space-y-3 text-sm text-slate-600 dark:text-slate-400">
            <div>
              <h2 className="mb-1 font-semibold text-slate-800 dark:text-slate-200">Connecting My As-Built</h2>
              <p>
                Create a key with only <strong>sync</strong> scope. In the app, open Settings → Engineering Archive, then
                enter <code>{origin}</code> and the key. Changes go both ways. Revoke the key if you lose the device.
              </p>
            </div>

            <div>
              <h2 className="mb-1 font-semibold text-slate-800 dark:text-slate-200">Connecting SirisAI</h2>
              <p>
                SirisAI auto-discovers read-only tools from an OpenAPI spec. Create a key with{" "}
                <strong>read</strong> scope above, then register this archive from SirisAI with:
              </p>
              <pre className="mt-1 overflow-x-auto rounded bg-slate-100 p-2 text-xs dark:bg-slate-900">
{`POST /siris/integrations
{
  "name": "engineering-archive",
  "base_url": "${origin}",
  "spec_url": "${origin}/api/openapi.json",
  "auth_header_name": "X-API-Key",
  "auth_header_value": "<the key>"
}`}
              </pre>
            </div>

            <div>
              <h2 className="mb-1 font-semibold text-slate-800 dark:text-slate-200">
                Connecting the APD project management app
              </h2>
              <p>
                Create a key with <strong>write</strong> scope, then have APD's site-visit export POST each
                photo to:
              </p>
              <pre className="mt-1 overflow-x-auto rounded bg-slate-100 p-2 text-xs dark:bg-slate-900">
{`curl -X POST ${origin}/api/external/site-visit-photos \\
  -H "X-API-Key: <the key>" \\
  -F "file=@photo.jpg" \\
  -F "projectName=Hillcrest Pump Station" \\
  -F "siteVisitId=<APD site visit id>" \\
  -F "externalId=<APD site visit photo id>" \\
  -F "externalSource=apd-gvw" \\
  -F "latitude=-33.86" \\
  -F "longitude=151.20" \\
  -F "takenAt=2026-09-10T14:00:00Z"`}
              </pre>
              <p className="mt-1">
                <code>projectName</code> is matched against asset names the same way scanned folders are —
                name the asset the same as the APD project to auto-sort, or pass an explicit{" "}
                <code>assetId</code> instead. <code>externalId</code> makes repeated calls idempotent.
              </p>
            </div>
          </div>
        </div>

        <div className="glass h-fit rounded-lg p-4">
          <h2 className="mb-3 text-sm font-semibold">Create API key</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
            className="space-y-3"
          >
            <input
              required
              placeholder="Label (e.g. SirisAI, APD GVW)"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
            <div className="space-y-1 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={scopes.read}
                  onChange={(e) => setScopes({ ...scopes, read: e.target.checked })}
                />
                Read (status, assets, recent media)
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={scopes.write}
                  onChange={(e) => setScopes({ ...scopes, write: e.target.checked })}
                />
                Write (upload site-visit photos)
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={scopes.sync}
                  onChange={(e) => setScopes({ ...scopes, sync: e.target.checked })}
                />
                Sync (My As-Built: see and change everything)
              </label>
            </div>
            <button
              type="submit"
              disabled={create.isPending || !Object.values(scopes).some(Boolean)}
              className="w-full rounded-full bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50 shadow-glow"
            >
              Create key
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
