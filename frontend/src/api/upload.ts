import { ApiError, request } from "./request";

export type UploadKind = "media" | "file" | "drawing" | "drawing-set";
export type UploadFields = Record<string, string | number | undefined>;

interface UploadState {
  id: string;
  offset: number;
  size: number;
  chunkSize: number;
}

/** The connection went and didn't come back within the retries (as opposed to the server saying no). */
export class ConnectionLost extends Error {
  constructor() {
    super("The connection dropped. What's already uploaded is kept, so trying again carries on from there.");
  }
}

const RETRY_WAITS_MS = [1000, 2000, 4000, 8000, 15000];
const temporary = (err: unknown) => !(err instanceof ApiError) || err.status === 409 || err.status === 429 || [500, 502, 504].includes(err.status);

// Remembers which upload a file belongs to, so picking the same file again after a reload resumes it.
function remembered(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function remember(key: string, id: string | null) {
  try {
    if (id) localStorage.setItem(key, id);
    else localStorage.removeItem(key);
  } catch {
    // resuming after a reload is a bonus, not a requirement
  }
}

/**
 * Uploads a file in pieces, carrying on after dropped connections, reloads and
 * server restarts. Resolves with what the server made of it.
 */
export async function uploadFile<T>(
  file: File,
  kind: UploadKind,
  fields: UploadFields = {},
  onProgress?: (fraction: number) => void,
): Promise<T> {
  const sent = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== ""));
  const key = `upload:${kind}:${file.name}:${file.size}:${file.lastModified}:${JSON.stringify(sent)}`;

  /** Runs one step, waiting and trying again while the problem looks temporary. */
  async function persist<R>(step: () => Promise<R>): Promise<R> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await step();
      } catch (err) {
        if (!temporary(err)) throw err;
        if (!navigator.onLine || attempt >= RETRY_WAITS_MS.length) throw err instanceof ApiError ? err : new ConnectionLost();
        await new Promise((resolve) => setTimeout(resolve, RETRY_WAITS_MS[attempt]));
      }
    }
  }

  const start = () => request<UploadState>("/uploads", { method: "POST", body: JSON.stringify({ kind, fileName: file.name, size: file.size, fields: sent }) });
  const earlier = remembered(key);
  let state = await persist(() =>
    earlier
      ? request<UploadState>(`/uploads/${earlier}`).catch((err) => {
          if (err instanceof ApiError && err.status === 404) return start();
          throw err;
        })
      : start(),
  );
  remember(key, state.id);

  try {
    while (state.offset < file.size) {
      onProgress?.(state.offset / file.size);
      const { id } = state;
      let first = true;
      state = await persist(async () => {
        // After any hiccup, ask what arrived rather than assume.
        const at = first ? state : await request<UploadState>(`/uploads/${id}`);
        first = false;
        if (at.offset >= file.size) return at;
        return request<UploadState>(`/uploads/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/octet-stream", "Upload-Offset": String(at.offset) },
          body: file.slice(at.offset, at.offset + at.chunkSize),
        });
      });
    }
    onProgress?.(1);
    const result = await persist(() => request<T>(`/uploads/${state.id}/finish`, { method: "POST" }));
    remember(key, null);
    return result;
  } catch (err) {
    // The server said no to this upload for good: don't resume it next time.
    if (err instanceof ApiError && !temporary(err)) remember(key, null);
    throw err;
  }
}
