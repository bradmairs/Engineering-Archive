import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../lib/AuthContext";
import { formatBytes, formatDate } from "../lib/format";

export default function Duplicates() {
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const { data, isLoading } = useQuery({ queryKey: ["duplicates"], queryFn: api.media.duplicates });

  const removeItem = useMutation({
    mutationFn: (id: string) => api.media.remove(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["duplicates"] });
      queryClient.invalidateQueries({ queryKey: ["stats"] });
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Duplicates</h1>
        <p className="text-sm text-slate-500">
          Photos/videos with identical content (same checksum) found at different paths — usually a
          re-imported card dump or a copy left in two folders. Nothing is deleted automatically; review
          each group and remove the copies you don't want directly on the NAS.
        </p>
      </div>

      {isLoading ? (
        <p className="text-slate-500">Loading…</p>
      ) : !data?.groups.length ? (
        <p className="text-slate-500">No exact duplicates found.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <div>
              <span className="text-lg font-semibold">{data.groups.length}</span>{" "}
              <span className="text-slate-500">duplicate groups</span>
            </div>
            <div>
              <span className="text-lg font-semibold">{data.totalDuplicateFiles}</span>{" "}
              <span className="text-slate-500">files involved</span>
            </div>
            <div>
              <span className="text-lg font-semibold">{formatBytes(data.wastedBytes)}</span>{" "}
              <span className="text-slate-500">recoverable</span>
            </div>
          </div>

          <div className="space-y-4">
            {data.groups.map((group) => (
              <div
                key={group.checksum}
                className="rounded-lg border border-slate-200 p-3 dark:border-slate-800"
              >
                <div className="mb-2 text-xs text-slate-500">
                  {group.count} copies · checksum {group.checksum.slice(0, 12)}…
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                  {group.items.map((item, i) => (
                    <div
                      key={item.id}
                      className="group block overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
                    >
                      <Link to={`/media/${item.id}`}>
                        <div className="relative aspect-square bg-slate-100 dark:bg-slate-800">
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
                          {i === 0 && (
                            <span className="absolute left-1 top-1 rounded bg-green-600/90 px-1.5 py-0.5 text-[10px] font-medium text-white">
                              First import
                            </span>
                          )}
                          {item.gpsLat !== null && item.gpsLon !== null && (
                            <span className="absolute bottom-1 left-1 rounded bg-teal-600/90 px-1.5 py-0.5 text-[10px] font-medium text-white">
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
                          <div className="truncate text-[11px] text-slate-500">{item.relPath}</div>
                          <div className="text-[11px] text-slate-500">{formatDate(item.importedAt)}</div>
                        </div>
                      </Link>
                      {isAdmin && i > 0 && (
                        <button
                          onClick={() => {
                            if (window.confirm(`Delete this copy (${item.fileName}) from the archive and the NAS?`)) {
                              removeItem.mutate(item.id);
                            }
                          }}
                          disabled={removeItem.isPending}
                          className="w-full border-t border-slate-100 px-2 py-1 text-[11px] font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-slate-800 dark:hover:bg-red-950/30"
                        >
                          Delete this copy
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
