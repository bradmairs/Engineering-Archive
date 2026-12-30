import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import type { AuditLogEntry, InspectionDue } from "../api/types";
import { Donut, Gauge, ProgressRing, Sparkline, StackedBars } from "../components/charts";
import ScanButton from "../components/ScanButton";
import { useAuth } from "../lib/AuthContext";
import { formatBytes, formatDate } from "../lib/format";

const ICONS = {
  photo: "M3 7a2 2 0 0 1 2-2h2l1.5-2h7L17 5h2a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm9 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
  file: "M7 3h7l5 5v12a1 1 0 0 1-1 1H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm7 0v5h5M9 13h6M9 17h6",
  drawing: "M4 20V4h16v16H4Zm0-6h8v6M12 4v10h8",
  asset: "M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21Zm0-9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
  review: "M9 12l2 2 4-4M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Z",
  upload: "M12 16V4m0 0-4 4m4-4 4 4M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3",
  layers: "M12 3 2 8l10 5 10-5-10-5Zm-10 9 10 5 10-5M2 16l10 5 10-5",
  alert: "M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z",
  check: "M5 13l4 4L19 7",
  clock: "M12 7v5l3 2M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Z",
};

function Icon({ d, className = "h-5 w-5" }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

function Widget({ title, action, children, className = "" }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`glass flex min-w-0 flex-col rounded-2xl p-4 ${className}`}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-600 dark:text-slate-300">{title}</h2>
        {action}
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </section>
  );
}

function StatTile({
  icon,
  label,
  value,
  to,
  trend,
  trendLabel,
  sub,
  color,
  className = "",
}: {
  icon: string;
  label: string;
  value: number;
  to: string;
  trend?: number[];
  trendLabel?: string;
  sub: string;
  color: string;
  className?: string;
}) {
  return (
    <Link to={to} className={`glass group flex flex-col gap-3 rounded-2xl p-4 transition hover:-translate-y-0.5 hover:border-brand-400/50 ${className}`}>
      <div className="flex items-center justify-between">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl text-white shadow-sm" style={{ background: color }}>
          <Icon d={icon} className="h-[18px] w-[18px]" />
        </span>
        {trend && <Sparkline values={trend} color={color} label={trendLabel ?? label} />}
      </div>
      <div>
        <div className="text-2xl font-semibold tabular-nums tracking-tight">{value.toLocaleString()}</div>
        <div className="text-sm text-slate-500">{label}</div>
      </div>
      <div className="text-xs text-slate-500">{sub}</div>
    </Link>
  );
}

function greeting(now: Date) {
  const h = now.getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function dueIn(a: InspectionDue): string {
  const days = Math.round((new Date(a.dueAt).getTime() - Date.now()) / 86_400_000);
  if (days < 0) return `${-days} day${days === -1 ? "" : "s"} overdue`;
  if (days === 0) return "due today";
  return `in ${days} day${days === 1 ? "" : "s"}`;
}

const PAST: Record<string, string> = {
  create: "created",
  update: "updated",
  delete: "deleted",
  upload: "uploaded",
  reassign: "reassigned",
  retag: "retagged",
  rename: "renamed",
  relocate: "moved the pin of",
  move: "moved",
  recategorize: "changed the type of",
  describe: "described",
  restore: "restored",
  "mark-inspected": "marked inspected",
  "import-csv": "imported assets from CSV",
  "import-files": "imported drawing files",
  "rename-with-ai": "re-ran AI naming on",
  "bulk-delete": "deleted several",
  "bulk-assign": "reassigned several",
  "bulk-review": "reviewed several",
  "bulk-tag": "tagged several",
};
const NOUN: Record<string, string> = {
  Inspection: "an inspection of",
  MediaItem: "photo/video",
  FileDocument: "file",
  DrawingSet: "drawing set",
  AssetType: "asset type",
  NoteLink: "note link",
  ShareLink: "share link",
  SiteVisitReport: "report",
  ApiKey: "API key",
};

function describeAction(e: AuditLogEntry): string {
  const verbKey = e.action.replace(/^[^.]+\./, "");
  const verb = PAST[verbKey] ?? verbKey.replace(/-/g, " ");
  const noun = NOUN[e.targetType] ?? e.targetType.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  let name = "";
  try {
    const detail = e.detail ? JSON.parse(e.detail) : null;
    name = detail?.name ?? detail?.title ?? detail?.fileName ?? detail?.label ?? "";
  } catch {
    // detail isn't JSON — leave the name out
  }
  if (verbKey.startsWith("import-")) return verb;
  return `${verb} ${noun}${name ? ` “${name}”` : ""}`;
}

function timeAgo(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return formatDate(iso);
}

export default function Dashboard() {
  const { username, isAdmin } = useAuth();
  const { data: stats } = useQuery({ queryKey: ["stats"], queryFn: api.stats });
  const { data: activity } = useQuery({ queryKey: ["stats", "activity"], queryFn: () => api.stats.activity(30) });
  const { data: storage } = useQuery({ queryKey: ["stats", "storage"], queryFn: api.stats.storage });
  const { data: system } = useQuery({ queryKey: ["system"], queryFn: api.system.get, enabled: isAdmin });
  const { data: recentScans } = useQuery({ queryKey: ["scan-runs"], queryFn: api.scan.recent });
  const { data: inspections } = useQuery({ queryKey: ["assets", "inspections-due"], queryFn: api.assets.inspectionsDue });
  const { data: sets } = useQuery({ queryKey: ["drawing-sets"], queryFn: api.drawingSets.list });
  const { data: audit } = useQuery({
    queryKey: ["audit-log", "dashboard"],
    queryFn: () => api.auditLog.list({ pageSize: 40 }),
    enabled: isAdmin,
  });

  const days = activity?.days ?? [];
  const lastWeek = days.slice(-7);
  const weekSum = (key: "media" | "files" | "drawings") => lastWeek.reduce((n, d) => n + d[key], 0);
  const overdue = inspections?.filter((a) => a.overdue) ?? [];
  const processingSets = sets?.filter((s) => s.status === "processing") ?? [];
  const failedSets = sets?.filter((s) => s.status === "failed") ?? [];
  const lastScanFailed = recentScans?.[0]?.status === "FAILED";
  const now = new Date();

  const attention: { label: string; to: string; tone: "warn" | "info" | "bad" }[] = [];
  if (stats?.needsReview) attention.push({ label: `${stats.needsReview} photos/videos to review`, to: "/review", tone: "warn" });
  if (stats?.filesNeedReview) attention.push({ label: `${stats.filesNeedReview} files to review`, to: "/file-review", tone: "warn" });
  if (overdue.length) attention.push({ label: `${overdue.length} inspection${overdue.length === 1 ? "" : "s"} overdue`, to: `/assets/${overdue[0].id}`, tone: "bad" });
  if (processingSets.length) attention.push({ label: `${processingSets.length} drawing set${processingSets.length === 1 ? "" : "s"} processing`, to: `/drawings/sets/${processingSets[0].id}`, tone: "info" });
  if (failedSets.length) attention.push({ label: `${failedSets.length} drawing set${failedSets.length === 1 ? "" : "s"} failed`, to: `/drawings/sets/${failedSets[0].id}`, tone: "bad" });
  const serverAlerts = (system?.alerts ?? []).filter((a) => !a.key.startsWith("inspection:"));
  if (serverAlerts.length) attention.push({ label: serverAlerts.length === 1 ? serverAlerts[0].title : `${serverAlerts.length} system alerts`, to: "/system", tone: "bad" });
  else if (lastScanFailed) attention.push({ label: "Last scan failed", to: "/", tone: "bad" });

  // Sign-ins are noise here (they're in the audit log); show what changed in the archive.
  const changes = (audit?.items ?? []).filter((e) => !e.action.startsWith("auth.")).slice(0, 8);
  const pct = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : 100);

  return (
    <div className="space-y-5">
      {/* Hero */}
      <section className="glass relative overflow-hidden rounded-3xl p-5 sm:p-6">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full opacity-60 blur-3xl"
          style={{ background: "radial-gradient(circle, rgba(95,211,255,0.45), transparent 70%)" }}
        />
        <div className="relative flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-sm text-slate-500">
              {now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
              {greeting(now)}, {username}
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              {stats
                ? `${(stats.totalMedia + stats.totalFiles + stats.totalDrawings).toLocaleString()} items across ${stats.totalAssets} assets · ${weekSum("media") + weekSum("files") + weekSum("drawings")} added this week`
                : "Loading your archive…"}
            </p>
          </div>
          {isAdmin && (
            <div className="flex flex-wrap gap-2">
              <Link to="/upload" className="btn-primary">
                <Icon d={ICONS.upload} className="h-4 w-4" /> Upload
              </Link>
              <Link to="/drawings/sets/new" className="btn-secondary">
                <Icon d={ICONS.layers} className="h-4 w-4" /> Drawing set
              </Link>
              <ScanButton target="MEDIA" label="Scan media" />
              <ScanButton target="FILES" label="Scan files" />
            </div>
          )}
        </div>
        <div className="relative mt-4 flex flex-wrap gap-2">
          {attention.length ? (
            attention.map((a) => (
              <Link
                key={a.label}
                to={a.to}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition hover:brightness-95 ${
                  a.tone === "bad"
                    ? "bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300"
                    : a.tone === "warn"
                      ? "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                      : "bg-brand-100 text-brand-800 dark:bg-brand-900/40 dark:text-brand-300"
                }`}
              >
                <Icon d={a.tone === "info" ? ICONS.clock : ICONS.alert} className="h-3.5 w-3.5" />
                {a.label}
              </Link>
            ))
          ) : stats ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-green-100 px-3 py-1 text-xs font-medium text-green-800 dark:bg-green-950/50 dark:text-green-300">
              <Icon d={ICONS.check} className="h-3.5 w-3.5" /> All caught up — nothing needs attention
            </span>
          ) : null}
        </div>
      </section>

      {/* KPI tiles */}
      {stats && (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
          <StatTile
            icon={ICONS.photo}
            label="Photos & videos"
            value={stats.totalMedia}
            to="/gallery"
            trend={days.map((d) => d.media)}
            trendLabel="Photos and videos added per day, last 30 days"
            sub={`${stats.totalPhotos.toLocaleString()} photos · ${stats.totalVideos.toLocaleString()} videos · +${weekSum("media")} this week`}
            color="var(--series-1)"
          />
          <StatTile
            icon={ICONS.file}
            label="Files"
            value={stats.totalFiles}
            to="/files"
            trend={days.map((d) => d.files)}
            trendLabel="Files added per day, last 30 days"
            sub={`+${weekSum("files")} this week`}
            color="var(--series-2)"
          />
          <StatTile
            icon={ICONS.drawing}
            label="Drawings"
            value={stats.totalDrawings}
            to="/drawings"
            trend={days.map((d) => d.drawings)}
            trendLabel="Drawings added per day, last 30 days"
            sub={`${stats.totalDrawingSets} set${stats.totalDrawingSets === 1 ? "" : "s"} · +${weekSum("drawings")} this week`}
            color="var(--series-3)"
          />
          <StatTile
            icon={ICONS.asset}
            label="Assets"
            value={stats.totalAssets}
            to="/assets"
            sub={`${stats.byAssetType.filter((t) => t._count.assets > 0).length} asset types in use`}
            color="#64748b"
          />
          <StatTile
            className="col-span-2 md:col-span-1"
            icon={ICONS.review}
            label="Waiting for review"
            value={stats.needsReview + stats.filesNeedReview}
            to={stats.needsReview ? "/review" : "/file-review"}
            sub={`${stats.needsReview} media · ${stats.filesNeedReview} files`}
            color={stats.needsReview + stats.filesNeedReview ? "#d97706" : "#16a34a"}
          />
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-12">
        <Widget title="Archive activity · last 30 days" className="lg:col-span-8">
          {days.length ? (
            <div className="-mx-1 overflow-x-auto px-1">
              <div className="min-w-[520px]">
                <StackedBars
                  data={days}
                  series={[
                    { key: "media", label: "Photos & videos", color: "var(--series-1)" },
                    { key: "files", label: "Files", color: "var(--series-2)" },
                    { key: "drawings", label: "Drawings", color: "var(--series-3)" },
                  ]}
                />
              </div>
            </div>
          ) : (
            <div className="h-44 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
          )}
        </Widget>

        <Widget title="Organisation progress" className="lg:col-span-4">
          {stats && (
            <div className="grid grid-cols-2 gap-y-4">
              <ProgressRing
                value={pct(stats.totalMedia - stats.needsReview, stats.totalMedia)}
                label="Media reviewed"
                detail={`${(stats.totalMedia - stats.needsReview).toLocaleString()} of ${stats.totalMedia.toLocaleString()}`}
              />
              <ProgressRing
                value={pct(stats.totalMedia - stats.unassignedMedia, stats.totalMedia)}
                label="Media on an asset"
                detail={`${stats.unassignedMedia.toLocaleString()} unassigned`}
              />
              <ProgressRing
                value={pct(stats.totalFiles - stats.filesNeedReview, stats.totalFiles)}
                label="Files reviewed"
                detail={`${(stats.totalFiles - stats.filesNeedReview).toLocaleString()} of ${stats.totalFiles.toLocaleString()}`}
                color="var(--series-2)"
              />
              {stats.aiEnabled ? (
                <ProgressRing
                  value={pct(stats.aiAnalyzed, stats.totalMedia)}
                  label="AI-described"
                  detail={`${stats.aiAnalyzed.toLocaleString()} photos/videos`}
                  color="var(--series-3)"
                />
              ) : (
                <ProgressRing
                  value={pct(stats.totalDrawings - (sets?.filter((s) => s.status !== "ready").length ?? 0), stats.totalDrawings)}
                  label="Drawings ready"
                  detail={`${stats.totalDrawings} drawings`}
                  color="var(--series-3)"
                />
              )}
            </div>
          )}
        </Widget>

        <Widget
          title="Latest photos & videos"
          className="lg:col-span-8"
          action={
            <Link to="/gallery" className="text-xs text-brand-600 hover:underline">
              Open gallery →
            </Link>
          }
        >
          {activity?.recentMedia.length ? (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {activity.recentMedia.map((m, i) => (
                <Link
                  key={m.id}
                  to={`/media/${m.id}`}
                  className={`group relative aspect-square overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-800 ${i === 9 ? "hidden sm:block" : ""}`}
                >
                  {m.thumbnailPath ? (
                    <img src={api.media.thumbnailUrl(m.id)} alt={m.fileName} loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-105" />
                  ) : (
                    <span className="flex h-full items-center justify-center text-slate-400">
                      <Icon d={ICONS.photo} className="h-6 w-6" />
                    </span>
                  )}
                  <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-2 pb-1.5 pt-5 text-[11px] text-white opacity-0 transition group-hover:opacity-100">
                    <span className="block truncate font-medium">{m.asset?.name ?? "Unassigned"}</span>
                    <span className="block truncate opacity-80">{timeAgo(m.importedAt)}</span>
                  </span>
                  {m.kind === "VIDEO" && (
                    <span className="absolute right-1.5 top-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white">Video</span>
                  )}
                </Link>
              ))}
            </div>
          ) : (
            <p className="text-sm text-slate-500">Nothing yet — upload or scan some photos.</p>
          )}
        </Widget>

        <Widget
          title="Assets by type"
          className="lg:col-span-4"
          action={
            <Link to="/assets" className="text-xs text-brand-600 hover:underline">
              All assets →
            </Link>
          }
        >
          {stats && stats.byAssetType.some((t) => t._count.assets > 0) ? (
            <Donut
              centerLabel="assets"
              parts={[...stats.byAssetType]
                .filter((t) => t._count.assets > 0)
                .sort((a, b) => b._count.assets - a._count.assets)
                .map((t) => ({ key: t.id, label: t.label, value: t._count.assets, color: t.color ?? "#64748b" }))}
            />
          ) : (
            <p className="text-sm text-slate-500">Give your assets a type to see the mix here.</p>
          )}
        </Widget>

        <Widget
          title="Inspections"
          className="lg:col-span-4"
          action={
            overdue.length ? (
              <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700 dark:bg-red-950/40 dark:text-red-400">
                {overdue.length} overdue
              </span>
            ) : undefined
          }
        >
          {inspections?.length ? (
            <ol className="relative space-y-3 border-l border-slate-200 pl-4 dark:border-slate-700">
              {inspections.slice(0, 6).map((a) => (
                <li key={a.id} className="relative">
                  <span
                    className={`absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-[var(--chart-gap)] ${a.overdue ? "bg-red-500" : "bg-brand-500"}`}
                  />
                  <Link to={`/assets/${a.id}`} className="block truncate text-sm font-medium hover:text-brand-600">
                    {a.name}
                  </Link>
                  <span className={`text-xs ${a.overdue ? "font-medium text-red-600 dark:text-red-400" : "text-slate-500"}`}>
                    {formatDate(a.dueAt)} · {dueIn(a)}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-slate-500">No inspection schedules set. Add one from an asset's page.</p>
          )}
        </Widget>

        <Widget title="Storage" className="lg:col-span-4">
          {storage ? (
            <div className="space-y-4">
              <div className="flex justify-around">
                {(
                  [
                    ["Media volume", storage.mediaVolume],
                    ["Files volume", storage.filesVolume],
                  ] as const
                ).map(([label, v]) =>
                  v ? (
                    <Gauge
                      key={label}
                      label={label}
                      usedPct={pct(v.totalBytes - v.freeBytes, v.totalBytes)}
                      critical={v.freeBytes / v.totalBytes < 0.1}
                      detail={`${formatBytes(v.freeBytes)} free${v.freeBytes / v.totalBytes < 0.1 ? " — running low" : ""}`}
                    />
                  ) : null,
                )}
              </div>
              <div className="flex justify-around text-center text-xs text-slate-500">
                <div>
                  <div className="text-base font-semibold text-slate-900 dark:text-slate-100">{formatBytes(storage.totalMediaBytes)}</div>
                  media
                </div>
                <div>
                  <div className="text-base font-semibold text-slate-900 dark:text-slate-100">{formatBytes(storage.totalFileBytes)}</div>
                  files
                </div>
              </div>
              {storage.topAssets.length > 0 && (
                <ul className="space-y-1.5 text-xs">
                  {storage.topAssets.slice(0, 4).map((a) => {
                    const size = a.mediaBytes + a.fileBytes;
                    const max = storage.topAssets[0].mediaBytes + storage.topAssets[0].fileBytes || 1;
                    return (
                      <li key={a.assetId}>
                        <div className="mb-0.5 flex justify-between gap-2">
                          <Link to={`/assets/${a.assetId}`} className="truncate hover:text-brand-600">
                            {a.name}
                          </Link>
                          <span className="shrink-0 text-slate-500">{formatBytes(size)}</span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-[var(--chart-track)]">
                          <div className="h-full rounded-full bg-[var(--series-1)]" style={{ width: `${(size / max) * 100}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ) : (
            <div className="h-40 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
          )}
        </Widget>

        <Widget
          title="Recent drawings"
          className="lg:col-span-4"
          action={
            <Link to="/drawings" className="text-xs text-brand-600 hover:underline">
              Drawings →
            </Link>
          }
        >
          {processingSets.map((s) => (
            <Link key={s.id} to={`/drawings/sets/${s.id}`} className="mb-3 block rounded-xl border border-brand-200 bg-brand-50/60 p-2.5 text-xs dark:border-brand-900 dark:bg-brand-900/20">
              <div className="mb-1 flex justify-between gap-2">
                <span className="truncate font-medium">{s.name}</span>
                <span className="shrink-0 text-slate-500">
                  {s.progress}/{s.sheetCount || "…"}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-[var(--chart-track)]">
                <div className="h-full rounded-full bg-brand-500" style={{ width: `${s.sheetCount ? (s.progress / s.sheetCount) * 100 : 5}%` }} />
              </div>
            </Link>
          ))}
          {activity?.recentDrawings.length ? (
            <ul className="space-y-2.5">
              {activity.recentDrawings.map((d) => (
                <li key={d.id} className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--series-3)] text-white">
                    <Icon d={ICONS.drawing} className="h-4 w-4" />
                  </span>
                  <span className="min-w-0">
                    <Link to={`/drawings/${d.id}`} className="block truncate text-sm font-medium hover:text-brand-600">
                      {d.title}
                    </Link>
                    <span className="block truncate text-xs text-slate-500">
                      {[d.drawingNumber, d.revision && `Rev ${d.revision}`, d.set?.name].filter(Boolean).join(" · ") || timeAgo(d.createdAt)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            !processingSets.length && <p className="text-sm text-slate-500">No drawings yet.</p>
          )}
        </Widget>

        {isAdmin && (
          <Widget
            title="Recent activity"
            className="lg:col-span-8"
            action={
              <Link to="/audit-log" className="text-xs text-brand-600 hover:underline">
                Audit log →
              </Link>
            }
          >
            {changes.length ? (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {changes.map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold uppercase text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {e.username.slice(0, 1)}
                      </span>
                      <span className="min-w-0 truncate">
                        <span className="font-medium">{e.username}</span>{" "}
                        <span className={e.action.includes("failed") ? "text-red-600 dark:text-red-400" : "text-slate-600 dark:text-slate-300"}>
                          {describeAction(e)}
                        </span>
                      </span>
                    </span>
                    <span className="shrink-0 text-xs text-slate-400">{timeAgo(e.createdAt)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">No activity yet.</p>
            )}
          </Widget>
        )}

        <Widget title="Scans" className={isAdmin ? "lg:col-span-4" : "lg:col-span-12"}>
          {recentScans?.length ? (
            <ul className="space-y-2.5">
              {recentScans.slice(0, 6).map((run) => (
                <li key={run.id} className="flex items-center justify-between gap-2 text-sm">
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        run.status === "SUCCEEDED" ? "bg-green-500" : run.status === "FAILED" ? "bg-red-500" : "animate-pulse bg-amber-500"
                      }`}
                    />
                    <span className="font-medium">{run.target === "MEDIA" ? "Media" : "Files"}</span>
                    <span className="truncate text-xs text-slate-500">
                      {run.status === "RUNNING"
                        ? `running · ${run.filesScanned} scanned`
                        : run.status === "FAILED"
                          ? "failed"
                          : [
                              run.filesAdded && `${run.filesAdded} added`,
                              run.filesUpdated && `${run.filesUpdated} updated`,
                              run.filesRemoved && `${run.filesRemoved} removed`,
                            ]
                              .filter(Boolean)
                              .join(" · ") || "no changes"}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-slate-400">{timeAgo(run.startedAt)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">No scans yet — use Scan media / Scan files above.</p>
          )}
        </Widget>
      </div>
    </div>
  );
}
