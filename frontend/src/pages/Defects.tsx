import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { SEVERITIES, SEVERITY_STYLE, STATUSES, STATUS_STYLE } from "../lib/defects";
import { formatDate } from "../lib/format";

const SEVERITY_RANK = Object.fromEntries(SEVERITIES.map((s, i) => [s, i]));

/** Every defect across all assets, filterable by status. Most severe first. */
export default function Defects() {
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? "open,monitoring";
  const { data, isLoading } = useQuery({ queryKey: ["defects", { status }], queryFn: () => api.defects.list({ status }) });

  const items = [...(data ?? [])].sort(
    (a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || b.createdAt.localeCompare(a.createdAt),
  );

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Defects</h1>
          <p className="text-sm text-slate-500">Logged from site photos or asset pages. Shown on the map and in site visit reports.</p>
        </div>
        <div className="flex rounded-full border border-slate-300 p-0.5 text-sm dark:border-slate-700">
          {[
            ["open,monitoring", "Unresolved"],
            ["open", "Open"],
            ["monitoring", "Monitoring"],
            ["fixed", "Fixed"],
            [STATUSES.join(","), "All"],
          ].map(([key, label]) => (
            <button
              key={key}
              onClick={() => setParams({ status: key })}
              className={`rounded-full px-3 py-1 ${status === key ? "bg-brand-600 text-white" : "text-slate-600 dark:text-slate-300"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <p className="text-slate-500">Loading…</p>
      ) : !items.length ? (
        <p className="text-slate-500">No defects here. Log one from a photo's page or an asset's page.</p>
      ) : (
        <div className="glass overflow-x-auto rounded-lg">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-slate-100 text-left text-slate-500 dark:bg-slate-900">
              <tr>
                <th className="px-3 py-2">Severity</th>
                <th className="px-3 py-2">Defect</th>
                <th className="px-3 py-2">Asset</th>
                <th className="px-3 py-2">Logged</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {items.map((d) => (
                <tr key={d.id} className="border-t border-slate-100 align-top dark:border-slate-800">
                  <td className="px-3 py-2">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${SEVERITY_STYLE[d.severity]}`}>
                      {d.severity}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex gap-2">
                      {d.mediaItem?.thumbnailPath && (
                        <Link to={`/media/${d.mediaItem.id}`}>
                          <img src={api.media.thumbnailUrl(d.mediaItem.id)} alt="" className="h-10 w-10 rounded object-cover" />
                        </Link>
                      )}
                      <div>
                        <p className="font-medium">{d.title}</p>
                        {d.description && <p className="text-xs text-slate-500">{d.description}</p>}
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    {d.asset ? (
                      <Link to={`/assets/${d.asset.id}`} className="text-brand-600 hover:underline">
                        {d.asset.name}
                      </Link>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-slate-500">
                    {formatDate(d.createdAt)}
                    {d.createdBy ? ` · ${d.createdBy}` : ""}
                  </td>
                  <td className={`px-3 py-2 font-medium ${STATUS_STYLE[d.status]}`}>
                    {d.status}
                    {d.resolvedAt && <span className="block text-[11px] font-normal text-slate-400">{formatDate(d.resolvedAt)}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
