import { apiErrorMessage } from "../api/client";
import { ApiError } from "../api/request";
import { uploadFile } from "../api/upload";

/**
 * Photos and videos taken with no signal, kept on this device (IndexedDB)
 * until they can upload. Survives closing the page or restarting the phone.
 */
export interface OutboxItem {
  id: string;
  file: File;
  assetId?: string;
  assetName?: string;
  latitude?: number;
  longitude?: number;
  addedAt: number;
  /** Why the server refused it, if it did. It waits for a decision rather than being retried. */
  error?: string;
}

export interface OutboxState {
  items: OutboxItem[];
  /** The one uploading now, and how far along (0 to 1). */
  uploading: { id: string; progress: number } | null;
}

let state: OutboxState = { items: [], uploading: null };
const listeners = new Set<() => void>();
function setState(next: Partial<OutboxState>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}
export const outboxState = () => state;
export function subscribeOutbox(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

let db: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("siris-archive", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("outbox", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch((err) => {
    db = null;
    throw err;
  });
  return db;
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = (await open()).transaction("outbox", mode);
  const req = action(tx.objectStore("outbox"));
  return new Promise((resolve, reject) => {
    // Resolved on completion, not on the request: only then is it really on disk.
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error ?? req.error);
  });
}

export async function loadOutbox() {
  const items = await run<OutboxItem[]>("readonly", (s) => s.getAll());
  setState({ items: items.sort((a, b) => a.addedAt - b.addedAt) });
}

/** Keeps a photo on this device. Rejects if the device has no room, so nobody believes a photo is safe when it isn't. */
export async function addToOutbox(item: OutboxItem) {
  // Asks the browser not to clear this under storage pressure; it may say no.
  void navigator.storage?.persist?.().catch(() => false);
  await run("readwrite", (s) => s.put(item));
  await loadOutbox();
}

export async function removeFromOutbox(id: string) {
  await run("readwrite", (s) => s.delete(id));
  await loadOutbox();
}

/** Clears a refusal so the next sync tries again, optionally without its asset (say it was deleted meanwhile). */
export async function retryOutboxItem(id: string, { withoutAsset = false } = {}) {
  const item = state.items.find((i) => i.id === id);
  if (!item) return;
  const { error: _error, assetId, assetName, ...rest } = item;
  await run("readwrite", (s) => s.put(withoutAsset ? rest : { ...rest, assetId, assetName }));
  await loadOutbox();
}

let syncing = false;

/** Uploads what's waiting, oldest first. Returns how many went up. Stops quietly when there's no connection. */
export async function syncOutbox(): Promise<number> {
  if (syncing || !navigator.onLine) return 0;
  syncing = true;
  let uploaded = 0;
  try {
    const work = async () => {
      await loadOutbox();
      for (const item of state.items.filter((i) => !i.error)) {
        try {
          setState({ uploading: { id: item.id, progress: 0 } });
          await uploadFile(
            item.file,
            "media",
            {
              clientId: item.id,
              assetId: item.assetId,
              latitude: item.latitude,
              longitude: item.longitude,
              takenAt: item.file.lastModified ? new Date(item.file.lastModified).toISOString() : undefined,
            },
            (progress) => setState({ uploading: { id: item.id, progress } }),
          );
          await removeFromOutbox(item.id);
          uploaded++;
        } catch (err) {
          const refused = err instanceof ApiError && err.status >= 400 && err.status < 500 && ![401, 403, 409, 429].includes(err.status);
          if (!refused) return; // no connection, signed out, or the server is having trouble: it all stays for next time
          await run("readwrite", (s) => s.put({ ...item, error: apiErrorMessage(err, "The server didn't accept it") }));
          await loadOutbox();
        }
      }
    };
    // One tab at a time, where the browser can arrange that (the ids make a double upload harmless anyway).
    if (navigator.locks) await navigator.locks.request("siris-outbox", { ifAvailable: true }, (lock) => (lock ? work() : undefined));
    else await work();
  } catch {
    // IndexedDB unavailable (some private windows): there's nothing waiting then
  } finally {
    syncing = false;
    setState({ uploading: null });
  }
  return uploaded;
}
