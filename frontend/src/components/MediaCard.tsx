import { Link } from "react-router-dom";
import { api } from "../api/client";
import type { MediaItem } from "../api/types";
import { formatDate } from "../lib/format";

export default function MediaCard({
  item,
  selectable,
  selected,
  onToggleSelect,
}: {
  item: MediaItem;
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: (id: string) => void;
}) {
  return (
    <Link
      to={`/media/${item.id}`}
      onClick={(e) => {
        if (selectable) {
          e.preventDefault();
          onToggleSelect?.(item.id);
        }
      }}
      className={`group block overflow-hidden rounded-lg border bg-white shadow-sm transition hover:shadow-md dark:bg-slate-900 ${
        selected
          ? "border-brand-500 ring-2 ring-brand-500"
          : "border-slate-200 dark:border-slate-800"
      }`}
    >
      <div className="relative aspect-square bg-slate-100 dark:bg-slate-800">
        {selectable && (
          <input
            type="checkbox"
            checked={!!selected}
            onChange={() => onToggleSelect?.(item.id)}
            onClick={(e) => e.stopPropagation()}
            className="absolute left-1 top-1 z-10 h-4 w-4 accent-brand-600"
          />
        )}
        {item.thumbnailPath ? (
          <img
            src={api.media.thumbnailUrl(item.id)}
            alt={item.fileName}
            loading="lazy"
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-slate-400">
            No preview
          </div>
        )}
        {item.kind === "VIDEO" && (
          <span className="absolute bottom-1 right-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white">
            VIDEO
          </span>
        )}
        {item.needsReview && (
          <span
            className={`absolute top-1 rounded bg-amber-500/90 px-1.5 py-0.5 text-[10px] font-medium text-white ${
              selectable ? "left-6" : "left-1"
            }`}
          >
            Review
          </span>
        )}
        {item.gpsLat !== null && item.gpsLon !== null && (
          <span
            className="absolute bottom-1 left-1 rounded bg-teal-600/90 px-1.5 py-0.5 text-[10px] font-medium text-white"
            title="Geotagged — shown on the Map"
          >
            GPS
          </span>
        )}
        {item.aiDescription && (
          <span
            className="absolute right-1 top-1 rounded bg-violet-600/90 px-1.5 py-0.5 text-[10px] font-medium text-white"
            title={item.aiDescription}
          >
            AI
          </span>
        )}
      </div>
      <div className="p-2">
        <div className="truncate text-xs font-medium">{item.fileName}</div>
        <div className="flex items-center justify-between text-[11px] text-slate-500">
          <span>{formatDate(item.capturedAt)}</span>
          <span className="truncate">{item.asset?.name ?? item.locationName ?? "Unassigned"}</span>
        </div>
      </div>
    </Link>
  );
}
