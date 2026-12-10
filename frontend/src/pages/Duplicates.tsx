import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import type { DuplicateGroup, MediaItem } from "../api/types";
import { useAuth } from "../lib/AuthContext";
import { formatBytes, formatDate } from "../lib/format";

const BTN_SECONDARY =
  "rounded-full border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800";
const BTN_DANGER =
  "rounded-full border border-red-300 px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:hover:bg-red-950/30";

function CopyCard({
  item,
  isKeeper,
  isFirstImport,
  selected,
  isAdmin,
  onKeep,
  onKeepOnly,
  onToggle,
}: {
  item: MediaItem;
  isKeeper: boolean;
  isFirstImport: boolean;
  selected: boolean;
  isAdmin: boolean;
  onKeep: () => void;
  onKeepOnly: () => void;
  onToggle: () => void;
}) {
  return (
    <div
      className={`glass overflow-hidden rounded-lg ${
        selected ? "ring-2 ring-red-500" : isKeeper ? "ring-2 ring-green-500" : ""
      }`}
    >
      <div className="relative aspect-square bg-slate-100 dark:bg-slate-800">
        <Link to={`/media/${item.id}`}>
          {item.thumbnailPath ? (
            <img
              src={api.media.thumbnailUrl(item.id)}
              alt={item.fileName}
              loading="lazy"
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full items-center justify-center text-xs text-slate-400">No preview</div>
          )}
        </Link>
        {isAdmin && (
          <label className="absolute left-1 top-1 flex cursor-pointer items-center gap-1 rounded bg-white/90 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 dark:bg-slate-900/90 dark:text-slate-200">
            <input type="checkbox" checked={selected} onChange={onToggle} className="h-3 w-3" />
            Select
          </label>
        )}
        {isKeeper && (
          <span className="absolute right-1 top-1 rounded bg-green-600/90 px-1.5 py-0.5 text-[10px] font-medium text-white">
            Keeping
          </span>
        )}
        <div className="absolute bottom-1 left-1 flex gap-1">
          {isFirstImport && (
            <span className="rounded bg-slate-700/80 px-1.5 py-0.5 text-[10px] font-medium text-white">First import</span>
          )}
          {item.gpsLat !== null && item.gpsLon !== null && (
            <span className="rounded bg-teal-600/90 px-1.5 py-0.5 text-[10px] font-medium text-white">GPS</span>
          )}
          {item.aiDescription && (
            <span
              className="rounded bg-violet-600/90 px-1.5 py-0.5 text-[10px] font-medium text-white"
              title={item.aiDescription}
            >
              AI
            </span>
          )}
        </div>
      </div>
      <div className="space-y-0.5 p-2 text-[11px] text-slate-500">
        <div className="truncate text-xs font-medium text-slate-900 dark:text-slate-100" title={item.fileName}>
          {item.fileName}
        </div>
        <div className="truncate" title={item.relPath}>
          {item.relPath}
        </div>
        <div>Imported {formatDate(item.importedAt)}</div>
        <div>File modified {formatDate(item.modifiedAt)}</div>
        {item.capturedAt && <div>Taken {formatDate(item.capturedAt)}</div>}
        <div className="truncate">{item.asset ? `Asset: ${item.asset.name}` : "No asset"}</div>
        {item.tags.length > 0 && <div className="truncate">Tags: {item.tags.map((t) => t.tag.name).join(", ")}</div>}
      </div>
      {isAdmin && (
        <div className="flex border-t border-slate-100 text-[11px] font-medium dark:border-slate-800">
          <button
            onClick={onKeep}
            disabled={isKeeper}
            className="flex-1 px-2 py-1 text-green-700 hover:bg-green-50 disabled:text-slate-400 disabled:hover:bg-transparent dark:text-green-400 dark:hover:bg-green-950/30"
          >
            Keep this
          </button>
          <button
            onClick={onKeepOnly}
            className="flex-1 border-l border-slate-100 px-2 py-1 text-red-600 hover:bg-red-50 dark:border-slate-800 dark:hover:bg-red-950/30"
            title="Keep this copy and move every other copy in this group to Trash"
          >
            Keep only this
          </button>
        </div>
      )}
    </div>
  );
}

export default function Duplicates() {
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const { data, isLoading } = useQuery({ queryKey: ["duplicates"], queryFn: api.media.duplicates });

  // Which copy to keep in each group (checksum → item id); defaults to the first import.
  const [keepers, setKeepers] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const keeperOf = (group: DuplicateGroup) =>
    group.items.some((i) => i.id === keepers[group.checksum]) ? keepers[group.checksum] : group.items[0].id;

  const groups = data?.groups ?? [];
  const allOthers = groups.flatMap((g) => g.items.filter((i) => i.id !== keeperOf(g)));

  const remove = useMutation({
    mutationFn: (ids: string[]) => api.media.bulkDelete(ids),
    onSuccess: (_result, ids) => {
      setSelected((prev) => new Set([...prev].filter((id) => !ids.includes(id))));
      queryClient.invalidateQueries({ queryKey: ["duplicates"] });
      queryClient.invalidateQueries({ queryKey: ["stats"] });
      queryClient.invalidateQueries({ queryKey: ["trash"] });
    },
  });

  function confirmAndDelete(items: MediaItem[], what: string) {
    if (!items.length) return;
    const bytes = items.reduce((sum, i) => sum + i.fileSize, 0);
    const wipedGroups = groups.filter((g) => g.items.every((i) => items.some((d) => d.id === i.id)));
    const warning = wipedGroups.length
      ? `\n\nWarning: this removes EVERY copy in ${wipedGroups.length} group${wipedGroups.length === 1 ? "" : "s"}, so nothing of ${wipedGroups.length === 1 ? "it" : "them"} stays in the archive.`
      : "";
    if (
      window.confirm(
        `Move ${what} (${items.length} file${items.length === 1 ? "" : "s"}, ${formatBytes(bytes)}) to Trash? You can restore them from Trash.${warning}`,
      )
    ) {
      remove.mutate(items.map((i) => i.id));
    }
  }

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const selectedItems = groups.flatMap((g) => g.items).filter((i) => selected.has(i.id));
  const recoverable = allOthers.reduce((sum, i) => sum + i.fileSize, 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Duplicates</h1>
        <p className="text-sm text-slate-500">
          Photos/videos with identical content (same checksum) found at different paths — usually a re-imported card
          dump or a copy left in two folders. In each group, mark the copy to <strong>keep</strong> (the first import is
          picked until you choose), then clear the rest a group at a time, all at once, or just the ones you tick.
          Deleted copies go to Trash and can be restored from there.
        </p>
      </div>

      {isLoading ? (
        <p className="text-slate-500">Loading…</p>
      ) : !groups.length ? (
        <p className="text-slate-500">No exact duplicates found.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <div>
              <span className="text-lg font-semibold">{groups.length}</span>{" "}
              <span className="text-slate-500">duplicate groups</span>
            </div>
            <div>
              <span className="text-lg font-semibold">{data!.totalDuplicateFiles}</span>{" "}
              <span className="text-slate-500">files involved</span>
            </div>
            <div>
              <span className="text-lg font-semibold">{formatBytes(recoverable)}</span>{" "}
              <span className="text-slate-500">recoverable keeping your chosen copies</span>
            </div>
          </div>

          {isAdmin && (
            <div className="glass sticky top-[72px] z-10 flex flex-wrap items-center gap-2 rounded-lg p-3 text-sm">
              <button
                onClick={() => confirmAndDelete(allOthers, "every copy except the one you're keeping in each group")}
                disabled={remove.isPending || !allOthers.length}
                className={BTN_DANGER}
              >
                Delete all duplicates ({allOthers.length})
              </button>
              <button
                onClick={() => confirmAndDelete(selectedItems, "the selected copies")}
                disabled={remove.isPending || !selectedItems.length}
                className={BTN_DANGER}
              >
                Delete selected ({selectedItems.length})
              </button>
              <button
                onClick={() => setSelected(new Set(allOthers.map((i) => i.id)))}
                disabled={!allOthers.length}
                className={BTN_SECONDARY}
              >
                Select all but kept
              </button>
              {selected.size > 0 && (
                <button onClick={() => setSelected(new Set())} className={BTN_SECONDARY}>
                  Clear selection
                </button>
              )}
              {remove.isPending && <span className="text-slate-500">Moving to Trash…</span>}
            </div>
          )}

          <div className="space-y-4">
            {groups.map((group) => {
              const keeper = keeperOf(group);
              const others = group.items.filter((i) => i.id !== keeper);
              return (
                <div key={group.checksum} className="glass rounded-lg p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-slate-500">
                      {group.count} copies · {formatBytes(group.items[0].fileSize)} each · checksum{" "}
                      {group.checksum.slice(0, 12)}…
                    </span>
                    {isAdmin && (
                      <button
                        onClick={() => confirmAndDelete(others, "the other copies in this group")}
                        disabled={remove.isPending}
                        className="text-xs font-medium text-red-600 hover:underline disabled:opacity-50"
                      >
                        Delete the other {others.length === 1 ? "copy" : `${others.length} copies`}
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                    {group.items.map((item, i) => (
                      <CopyCard
                        key={item.id}
                        item={item}
                        isKeeper={item.id === keeper}
                        isFirstImport={i === 0}
                        selected={selected.has(item.id)}
                        isAdmin={isAdmin}
                        onKeep={() => setKeepers((k) => ({ ...k, [group.checksum]: item.id }))}
                        onKeepOnly={() =>
                          confirmAndDelete(
                            group.items.filter((other) => other.id !== item.id),
                            `the other copies of ${item.fileName}`,
                          )
                        }
                        onToggle={() => toggle(item.id)}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
