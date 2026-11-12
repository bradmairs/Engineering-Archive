import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { listQueued, subscribe, syncProgress, syncQueue } from "../lib/offlineQueue";

/** Sends queued offline uploads when the connection returns, and shows what's waiting. */
export default function OfflineSync() {
  const queryClient = useQueryClient();
  const [count, setCount] = useState(0);
  const [failed, setFailed] = useState(0);
  const [online, setOnline] = useState(navigator.onLine);
  const [progress, setProgress] = useState(syncProgress());

  useEffect(() => {
    const refresh = async () => {
      const items = await listQueued();
      setCount(items.length);
      setFailed(items.filter((i) => i.lastError).length);
      setProgress(syncProgress());
    };
    const sync = async () => {
      const { uploaded } = await syncQueue();
      if (uploaded) {
        queryClient.invalidateQueries({ queryKey: ["media"] });
        queryClient.invalidateQueries({ queryKey: ["stats"] });
        queryClient.invalidateQueries({ queryKey: ["review-queue"] });
      }
    };
    const onOnline = () => {
      setOnline(true);
      void sync();
    };
    const onOffline = () => setOnline(false);
    const unsubscribe = subscribe(() => void refresh());
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    void refresh().then(sync);
    // Belt and braces: "online" events are unreliable on some phones.
    const timer = setInterval(() => void sync(), 60_000);
    return () => {
      unsubscribe();
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      clearInterval(timer);
    };
  }, [queryClient]);

  if (!count && online) return null;
  return (
    <div className="border-b border-amber-300/60 bg-amber-50/90 px-4 py-1.5 text-center text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
      {!online && "You're offline. "}
      {progress
        ? `Uploading saved photos… ${progress.done}/${progress.total}`
        : count
          ? `${count} upload${count === 1 ? "" : "s"} saved on this device${online ? "" : ", waiting for signal"}.`
          : "Photos you upload now are saved on this device and sent when you're back online."}
      {failed > 0 && !progress && ` ${failed} couldn't be sent — open Upload to see why.`}
      {online && count > 0 && !progress && (
        <button onClick={() => void syncQueue()} className="ml-2 underline">
          Retry now
        </button>
      )}
    </div>
  );
}
