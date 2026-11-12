import { api } from "../api/client";

/**
 * Uploads taken with no signal (site visits) are kept in IndexedDB on the
 * device and sent automatically once a connection is back. Each carries a
 * client-generated id the server uses to de-duplicate, so a retry after a
 * dropped connection never creates the photo twice.
 */
export interface QueuedUpload {
  id: string;
  blob: Blob;
  fileName: string;
  assetId?: string;
  latitude?: number;
  longitude?: number;
  notes?: string;
  createdAt: number;
  lastError?: string;
}

const DB_NAME = "ea-offline";
const STORE = "uploads";
const listeners = new Set<() => void>();
let syncing = false;
let progress: { done: number; total: number } | null = null;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = run(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function notify() {
  listeners.forEach((fn) => fn());
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function syncProgress() {
  return progress;
}

export function newUploadId(): string {
  return crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export async function enqueueUpload(item: Omit<QueuedUpload, "createdAt">): Promise<void> {
  await tx("readwrite", (s) => s.put({ ...item, createdAt: Date.now() }));
  notify();
}

export async function listQueued(): Promise<QueuedUpload[]> {
  try {
    const all = await tx<QueuedUpload[]>("readonly", (s) => s.getAll());
    return all.sort((a, b) => a.createdAt - b.createdAt);
  } catch {
    return [];
  }
}

export async function removeQueued(id: string): Promise<void> {
  await tx("readwrite", (s) => s.delete(id));
  notify();
}

/** A failure caused by having no connection, as opposed to the server rejecting the upload. */
export function isNetworkError(err: unknown): boolean {
  return err instanceof TypeError || !navigator.onLine;
}

/**
 * Sends everything queued, oldest first. Stops at the first network failure
 * (still offline) or when the session has expired (401 — needs a login);
 * an upload the server rejects outright stays queued with its error shown.
 */
export async function syncQueue(): Promise<{ uploaded: number; remaining: number }> {
  if (syncing || !navigator.onLine) return { uploaded: 0, remaining: (await listQueued()).length };
  syncing = true;
  let uploaded = 0;
  try {
    const items = await listQueued();
    progress = { done: 0, total: items.length };
    notify();
    for (const item of items) {
      try {
        await api.upload(item.blob, {
          assetId: item.assetId,
          latitude: item.latitude,
          longitude: item.longitude,
          notes: item.notes,
          clientUploadId: item.id,
          fileName: item.fileName,
        });
        await removeQueued(item.id);
        uploaded++;
      } catch (err) {
        if (isNetworkError(err)) break;
        const message = (err as Error).message;
        if (message.startsWith("401")) break;
        // An asset deleted while offline: keep the photo, just unassign it.
        if (message.startsWith("400") && item.assetId && message.includes("assetId")) {
          await tx("readwrite", (s) => s.put({ ...item, assetId: undefined, lastError: undefined }));
          continue;
        }
        await tx("readwrite", (s) => s.put({ ...item, lastError: message.slice(0, 200) }));
      }
      progress = { done: uploaded, total: items.length };
      notify();
    }
  } finally {
    syncing = false;
    progress = null;
    notify();
  }
  return { uploaded, remaining: (await listQueued()).length };
}
