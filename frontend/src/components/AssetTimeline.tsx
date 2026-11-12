import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import type { TimelineEvent } from "../api/types";
import { formatDate } from "../lib/format";

const ICON: Record<TimelineEvent["type"], string> = {
  photo: "📷",
  video: "🎬",
  file: "📄",
  report: "📝",
  defect: "⚠️",
  "defect-fixed": "✅",
  activity: "•",
};

const FILTERS: { key: string; label: string; types: TimelineEvent["type"][] }[] = [
  { key: "all", label: "Everything", types: [] },
  { key: "media", label: "Photos & videos", types: ["photo", "video"] },
  { key: "files", label: "Documents", types: ["file"] },
  { key: "reports", label: "Reports", types: ["report"] },
  { key: "defects", label: "Defects", types: ["defect", "defect-fixed"] },
];

/** Everything that happened to an asset, newest first, grouped by day (photos of the same day collapse into a strip). */
export default function AssetTimeline({ assetId }: { assetId: string }) {
  const { data, isLoading } = useQuery({ queryKey: ["timeline", assetId], queryFn: () => api.timeline(assetId) });
  const [filter, setFilter] = useState("all");

  const days = useMemo(() => {
    const types = FILTERS.find((f) => f.key === filter)?.types ?? [];
    const events = (data?.events ?? []).filter((e) => !types.length || types.includes(e.type));
    const groups = new Map<string, TimelineEvent[]>();
    for (const e of events) {
      const day = e.at.slice(0, 10);
      groups.set(day, [...(groups.get(day) ?? []), e]);
    }
    return [...groups.entries()];
  }, [data, filter]);

  if (isLoading) return <p className="text-sm text-slate-500">Loading timeline…</p>;

  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-1.5">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            onClick={() => setFilter(f.key)}
            className={`rounded-full border px-3 py-0.5 text-xs ${
              filter === f.key
                ? "border-brand-600 bg-brand-600 text-white"
                : "border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {!days.length ? (
        <p className="text-sm text-slate-500">Nothing here yet.</p>
      ) : (
        <ol className="relative space-y-4 border-l border-slate-200 pl-5 dark:border-slate-800">
          {days.map(([day, events]) => {
            const media = events.filter((e) => e.type === "photo" || e.type === "video");
            const other = events.filter((e) => e.type !== "photo" && e.type !== "video");
            return (
              <li key={day}>
                <span className="absolute -left-1.5 mt-1 h-3 w-3 rounded-full border-2 border-white bg-brand-500 dark:border-slate-950" />
                <p className="mb-1 text-xs font-semibold text-slate-500">{formatDate(day)}</p>
                {media.length > 0 && (
                  <div className="mb-1.5">
                    <p className="mb-1 text-sm">
                      {ICON.photo} {media.length} photo{media.length === 1 ? "" : "s"}/video{media.length === 1 ? "" : "s"}
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {media.slice(0, 12).map((m) => (
                        <Link key={m.mediaId} to={`/media/${m.mediaId}`} title={m.detail ?? m.title}>
                          {m.hasThumbnail ? (
                            <img src={api.media.thumbnailUrl(m.mediaId!)} alt="" loading="lazy" className="h-14 w-14 rounded object-cover" />
                          ) : (
                            <div className="flex h-14 w-14 items-center justify-center rounded bg-slate-200 text-lg dark:bg-slate-800">
                              {ICON[m.type]}
                            </div>
                          )}
                        </Link>
                      ))}
                      {media.length > 12 && (
                        <span className="flex h-14 items-center px-2 text-xs text-slate-500">+{media.length - 12} more</span>
                      )}
                    </div>
                  </div>
                )}
                <ul className="space-y-1">
                  {other.map((e, i) => (
                    <li key={i} className="text-sm">
                      <span className="mr-1.5">{ICON[e.type]}</span>
                      {e.fileId ? (
                        <Link to={`/files?q=${encodeURIComponent(e.title)}`} className="text-brand-600 hover:underline">
                          {e.title}
                        </Link>
                      ) : e.reportId ? (
                        <a href={`/api/site-visit-reports/${e.reportId}/download`} className="text-brand-600 hover:underline">
                          {e.title}
                        </a>
                      ) : (
                        <span className={e.type === "activity" ? "text-slate-500" : ""}>{e.title}</span>
                      )}
                      {e.detail && <span className="ml-1.5 text-xs text-slate-500">{e.detail}</span>}
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
