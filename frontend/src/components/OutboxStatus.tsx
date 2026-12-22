import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { Link } from "react-router-dom";
import { loadOutbox, outboxState, removeFromOutbox, retryOutboxItem, subscribeOutbox, syncOutbox } from "../lib/outbox";
import { formatBytes, formatDateTime } from "../lib/format";

const RETRY_MS = 60_000;

/** Sends waiting photos when the app opens, comes back to the front or regains signal, and every minute meanwhile. */
export function useOutboxSync(enabled: boolean) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    const sync = async () => {
      if (document.visibilityState === "hidden") return;
      if (await syncOutbox()) {
        queryClient.invalidateQueries({ queryKey: ["media"] });
        queryClient.invalidateQueries({ queryKey: ["stats"] });
      }
    };
    void loadOutbox().then(sync, () => undefined);
    const timer = setInterval(sync, RETRY_MS);
    window.addEventListener("online", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [enabled, queryClient]);
}

/** A strip under the menu whenever photos are waiting on this device. */
export function OutboxBanner() {
  const { items, uploading } = useSyncExternalStore(subscribeOutbox, outboxState);
  if (!items.length) return null;
  const refused = items.filter((i) => i.error).length;
  return (
    <Link
      to="/upload"
      className={`block px-4 py-1.5 text-center text-sm font-medium ${
        refused ? "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-200" : "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200"
      }`}
    >
      {refused
        ? `${refused} photo${refused === 1 ? "" : "s"} on this device couldn't upload`
        : `${items.length} photo${items.length === 1 ? "" : "s"} on this device ${uploading ? "uploading…" : "waiting to upload"}`}
    </Link>
  );
}

/** What's waiting, on the Upload page. */
export function OutboxList() {
  const { items, uploading } = useSyncExternalStore(subscribeOutbox, outboxState);
  if (!items.length) return null;
  return (
    <section className="glass mb-4 space-y-2 rounded-lg p-4 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Waiting on this device ({items.length})</h2>
        <button onClick={() => void syncOutbox()} disabled={!!uploading} className="btn-secondary">
          {uploading ? "Uploading…" : "Upload now"}
        </button>
      </div>
      <p className="text-xs text-slate-500">
        These upload by themselves when there's a connection and the archive is open. Until then this device has the only copy, so
        don't clear its browser data.
      </p>
      <ul className="divide-y divide-slate-100 dark:divide-slate-800">
        {items.map((i) => (
          <li key={i.id} className="py-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate">
                {i.file.name}{" "}
                <span className="text-xs text-slate-500">
                  {formatBytes(i.file.size)} · {formatDateTime(new Date(i.addedAt).toISOString())}
                  {i.assetName && ` · ${i.assetName}`}
                </span>
              </span>
              <span className="shrink-0 text-xs text-slate-500">
                {uploading?.id === i.id ? (
                  `${Math.round(uploading.progress * 100)}%`
                ) : (
                  <button
                    onClick={() => window.confirm(`Remove "${i.file.name}" from this device? It hasn't been uploaded, so it will be lost.`) && void removeFromOutbox(i.id)}
                    className="text-red-600 hover:underline"
                  >
                    Remove
                  </button>
                )}
              </span>
            </div>
            {i.error && (
              <p className="text-xs text-red-600 dark:text-red-400">
                {i.error}.{" "}
                <button onClick={() => void retryOutboxItem(i.id).then(syncOutbox)} className="underline">
                  Try again
                </button>
                {i.assetId && (
                  <>
                    {" · "}
                    <button onClick={() => void retryOutboxItem(i.id, { withoutAsset: true }).then(syncOutbox)} className="underline">
                      Upload without the asset
                    </button>
                  </>
                )}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
