import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api/client";
import ScanButton from "../components/ScanButton";
import { formatBytes, formatDate } from "../lib/format";

function StatCard({ label, value, to }: { label: string; value: number | string; to?: string }) {
  const inner = (
    <div className="glass rounded-lg p-4 transition hover:shadow">
      <div className="text-2xl font-semibold">{value}</div>
      <div className="text-sm text-slate-500">{label}</div>
    </div>
  );
  return to ? <Link to={to}>{inner}</Link> : inner;
}

function DiskBar({ label, usage }: { label: string; usage: { freeBytes: number; totalBytes: number } }) {
  const usedBytes = usage.totalBytes - usage.freeBytes;
  const usedPct = usage.totalBytes > 0 ? (usedBytes / usage.totalBytes) * 100 : 0;
  const low = usage.freeBytes / usage.totalBytes < 0.1;
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-xs text-slate-500">
        <span>{label}</span>
        <span className={low ? "font-medium text-red-600" : ""}>
          {formatBytes(usage.freeBytes)} free of {formatBytes(usage.totalBytes)}
          {low && " — running low"}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
        <div
          className={`h-full rounded-full ${low ? "bg-red-500" : "bg-brand-600"}`}
          style={{ width: `${Math.min(100, usedPct)}%` }}
        />
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { data: stats, isLoading } = useQuery({ queryKey: ["stats"], queryFn: api.stats });
  const { data: recentScans } = useQuery({ queryKey: ["scan-runs"], queryFn: api.scan.recent });
  const { data: storage } = useQuery({ queryKey: ["stats", "storage"], queryFn: api.stats.storage });
  const navigate = useNavigate();
  const [question, setQuestion] = useState("");
  const { data: openDefects } = useQuery({
    queryKey: ["defects", { status: "open,monitoring" }],
    queryFn: () => api.defects.list({ status: "open,monitoring" }),
  });
  function ask(e: FormEvent) {
    e.preventDefault();
    if (question.trim().length >= 3) navigate(`/ask?q=${encodeURIComponent(question.trim())}`);
  }
  const { data: inspectionsDue } = useQuery({
    queryKey: ["assets", "inspections-due"],
    queryFn: api.assets.inspectionsDue,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Dashboard</h1>
        <div className="flex gap-2">
          <ScanButton target="MEDIA" label="Scan media" />
          <ScanButton target="FILES" label="Scan files" />
        </div>
      </div>

      <form onSubmit={ask} className="flex gap-2">
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask the archive — e.g. photos of corroded valves, or minimum cover under roads"
          className="glass min-w-0 flex-1 rounded-full px-4 py-2 text-sm"
        />
        <button type="submit" disabled={question.trim().length < 3} className="btn-primary">
          Ask
        </button>
      </form>

      {isLoading || !stats ? (
        <p className="text-slate-500">Loading…</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            <StatCard label="Photos" value={stats.totalPhotos} to="/gallery?kind=PHOTO" />
            <StatCard label="Videos" value={stats.totalVideos} to="/gallery?kind=VIDEO" />
            <StatCard label="Unassigned media" value={stats.unassignedMedia} to="/gallery?unassigned=true" />
            <StatCard label="Media to review" value={stats.needsReview} to="/gallery?needsReview=true" />
            <StatCard label="Assets" value={stats.totalAssets} to="/assets" />
            <StatCard label="Files" value={stats.totalFiles} to="/files" />
            <StatCard label="Files to review" value={stats.filesNeedReview} to="/file-review" />
            <StatCard label="Open defects" value={openDefects?.length ?? "—"} to="/defects" />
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

      <div className="grid gap-4 lg:grid-cols-2">
        {storage && (
          <div className="glass rounded-lg p-4">
            <h2 className="mb-3 text-sm font-semibold text-slate-500">Storage</h2>
            <div className="mb-3 flex gap-6 text-sm">
              <div>
                <span className="text-lg font-semibold">{formatBytes(storage.totalMediaBytes)}</span>{" "}
                <span className="text-slate-500">media</span>
              </div>
              <div>
                <span className="text-lg font-semibold">{formatBytes(storage.totalFileBytes)}</span>{" "}
                <span className="text-slate-500">files</span>
              </div>
            </div>
            <div className="space-y-2">
              {storage.mediaVolume && <DiskBar label="Media volume" usage={storage.mediaVolume} />}
              {storage.filesVolume && <DiskBar label="Files volume" usage={storage.filesVolume} />}
            </div>
            {storage.topAssets.length > 0 && (
              <div className="mt-4">
                <h3 className="mb-1 text-xs font-medium text-slate-500">Largest assets</h3>
                <ul className="space-y-1 text-xs">
                  {storage.topAssets.slice(0, 5).map((a) => (
                    <li key={a.assetId} className="flex items-center justify-between gap-2">
                      <Link to={`/assets/${a.assetId}`} className="truncate text-brand-600 hover:underline">
                        {a.name}
                      </Link>
                      <span className="shrink-0 text-slate-500">{formatBytes(a.mediaBytes + a.fileBytes)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {!!inspectionsDue?.length && (
          <div className="glass rounded-lg p-4">
            <h2 className="mb-3 text-sm font-semibold text-slate-500">
              Inspections due
              {inspectionsDue.some((a) => a.overdue) && (
                <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700 dark:bg-red-950/40 dark:text-red-400">
                  {inspectionsDue.filter((a) => a.overdue).length} overdue
                </span>
              )}
            </h2>
            <ul className="space-y-1 text-sm">
              {inspectionsDue.slice(0, 8).map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2">
                  <Link to={`/assets/${a.id}`} className="truncate text-brand-600 hover:underline">
                    {a.name}
                  </Link>
                  <span className={`shrink-0 text-xs ${a.overdue ? "font-medium text-red-600" : "text-slate-500"}`}>
                    {formatDate(a.dueAt)}
                    {a.overdue && " (overdue)"}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div>
        <h2 className="mb-2 text-sm font-semibold text-slate-500">Recent scans</h2>
        <div className="glass overflow-x-auto rounded-lg">
          <table className="w-full min-w-[640px] text-sm">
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
