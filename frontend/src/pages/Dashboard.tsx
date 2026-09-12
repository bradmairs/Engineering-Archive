import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import ScanButton from "../components/ScanButton";

function StatCard({ label, value, to }: { label: string; value: number | string; to?: string }) {
  const inner = (
    <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm transition hover:shadow dark:border-slate-800 dark:bg-slate-900">
      <div className="text-2xl font-semibold">{value}</div>
      <div className="text-sm text-slate-500">{label}</div>
    </div>
  );
  return to ? <Link to={to}>{inner}</Link> : inner;
}

export default function Dashboard() {
  const { data: stats, isLoading } = useQuery({ queryKey: ["stats"], queryFn: api.stats });
  const { data: recentScans } = useQuery({ queryKey: ["scan-runs"], queryFn: api.scan.recent });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Dashboard</h1>
        <div className="flex gap-2">
          <ScanButton target="MEDIA" label="Scan media" />
          <ScanButton target="FILES" label="Scan files" />
        </div>
      </div>

      {isLoading || !stats ? (
        <p className="text-slate-500">Loading…</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            <StatCard label="Photos" value={stats.totalPhotos} to="/gallery?kind=PHOTO" />
            <StatCard label="Videos" value={stats.totalVideos} to="/gallery?kind=VIDEO" />
            <StatCard label="Unassigned media" value={stats.unassignedMedia} to="/gallery?unassigned=true" />
            <StatCard label="Needs review" value={stats.needsReview} to="/gallery?needsReview=true" />
            <StatCard label="Assets" value={stats.totalAssets} to="/assets" />
            <StatCard label="Files" value={stats.totalFiles} to="/files" />
            {stats.aiEnabled && (
              <StatCard label="AI-analyzed" value={stats.aiAnalyzed} to="/gallery?needsReview=true" />
            )}
          </div>

          {stats.byAssetType.length > 0 && (
            <div>
              <h2 className="mb-2 text-sm font-semibold text-slate-500">Assets by type</h2>
              <div className="flex flex-wrap gap-2">
                {stats.byAssetType.map((t) => (
                  <span
                    key={t.id}
                    className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs dark:border-slate-800 dark:bg-slate-900"
                    style={t.color ? { borderColor: t.color } : undefined}
                  >
                    {t.label}: {t._count.assets}
                  </span>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      <div>
        <h2 className="mb-2 text-sm font-semibold text-slate-500">Recent scans</h2>
        <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
          <table className="w-full text-sm">
            <thead className="bg-slate-100 text-left text-slate-500 dark:bg-slate-900">
              <tr>
                <th className="px-3 py-2">Target</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Started</th>
                <th className="px-3 py-2">Scanned</th>
                <th className="px-3 py-2">Added</th>
                <th className="px-3 py-2">Updated</th>
                <th className="px-3 py-2">Removed</th>
              </tr>
            </thead>
            <tbody>
              {recentScans?.map((run) => (
                <tr key={run.id} className="border-t border-slate-100 dark:border-slate-800">
                  <td className="px-3 py-2">{run.target}</td>
                  <td className="px-3 py-2">
                    <span
                      className={
                        run.status === "SUCCEEDED"
                          ? "text-green-600"
                          : run.status === "FAILED"
                            ? "text-red-600"
                            : "text-amber-600"
                      }
                    >
                      {run.status}
                    </span>
                  </td>
                  <td className="px-3 py-2">{new Date(run.startedAt).toLocaleString()}</td>
                  <td className="px-3 py-2">{run.filesScanned}</td>
                  <td className="px-3 py-2">{run.filesAdded}</td>
                  <td className="px-3 py-2">{run.filesUpdated}</td>
                  <td className="px-3 py-2">{run.filesRemoved}</td>
                </tr>
              ))}
              {!recentScans?.length && (
                <tr>
                  <td colSpan={7} className="px-3 py-4 text-center text-slate-500">
                    No scans yet — click "Scan media" or "Scan files" to index your volumes.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
