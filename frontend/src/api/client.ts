import type {
  ApiKey,
  ApiKeyCreated,
  Asset,
  AssetType,
  AuthUser,
  DuplicatesResponse,
  FileDocument,
  MediaGeoItem,
  MediaItem,
  Paginated,
  ScanRun,
  SearchResponse,
  Stats,
  Tag,
} from "./types";

const BASE = "/api";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  // Fastify's JSON body parser rejects a request declaring
  // Content-Type: application/json with an empty body (FST_ERR_CTP_EMPTY_JSON_BODY)
  // — only set it when there's actually a body to send.
  const headers = init?.body !== undefined ? { "Content-Type": "application/json", ...init.headers } : init?.headers;
  const res = await fetch(`${BASE}${path}`, { ...init, headers });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`${res.status} ${res.statusText}: ${body}`);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

function qs(params: Record<string, string | number | boolean | undefined>): string {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== "");
  if (!entries.length) return "";
  return "?" + new URLSearchParams(entries.map(([k, v]) => [k, String(v)])).toString();
}

export const api = {
  stats: () => request<Stats>("/stats"),
  search: (q: string) => request<SearchResponse>(`/search${qs({ q })}`),

  auth: {
    me: () => request<AuthUser>("/auth/me"),
    login: (username: string, password: string) =>
      request<AuthUser>("/auth/login", { method: "POST", body: JSON.stringify({ username, password }) }),
    logout: () => request<void>("/auth/logout", { method: "POST" }),
  },

  media: {
    list: (params: {
      assetId?: string;
      assetTypeId?: string;
      kind?: string;
      tag?: string;
      from?: string;
      to?: string;
      q?: string;
      unassigned?: boolean;
      needsReview?: boolean;
      page?: number;
      pageSize?: number;
    }) => request<Paginated<MediaItem>>(`/media${qs(params)}`),
    get: (id: string) => request<MediaItem>(`/media/${id}`),
    update: (id: string, data: { assetId?: string | null; needsReview?: boolean; tagNames?: string[] }) =>
      request<MediaItem>(`/media/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    thumbnailUrl: (id: string) => `${BASE}/media/${id}/thumbnail`,
    originalUrl: (id: string) => `${BASE}/media/${id}/original`,
    duplicates: () => request<DuplicatesResponse>("/media/duplicates"),
    geo: (params: { assetId?: string } = {}) =>
      request<{ items: MediaGeoItem[] }>(`/media/geo${qs(params)}`),
    remove: (id: string) => request<void>(`/media/${id}`, { method: "DELETE" }),
    analyze: (id: string) => request<MediaItem>(`/media/${id}/analyze`, { method: "POST" }),
    applySuggestedName: (id: string) =>
      request<MediaItem>(`/media/${id}/apply-suggested-name`, { method: "POST" }),
    rename: (id: string, name: string) =>
      request<MediaItem>(`/media/${id}/rename`, { method: "POST", body: JSON.stringify({ name }) }),
  },

  assets: {
    list: (params: { assetTypeId?: string } = {}) => request<Asset[]>(`/assets${qs(params)}`),
    get: (id: string) => request<Asset & { children: Asset[] }>(`/assets/${id}`),
    create: (data: Partial<Asset>) =>
      request<Asset>("/assets", { method: "POST", body: JSON.stringify(data) }),
    update: (id: string, data: Partial<Asset>) =>
      request<Asset>(`/assets/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    remove: (id: string) => request<void>(`/assets/${id}`, { method: "DELETE" }),
    exportUrl: (id: string) => `${BASE}/assets/${id}/export`,
  },

  assetTypes: {
    list: () => request<AssetType[]>("/asset-types"),
    create: (data: { key: string; label: string; icon?: string; color?: string }) =>
      request<AssetType>("/asset-types", { method: "POST", body: JSON.stringify(data) }),
    update: (id: string, data: Partial<{ key: string; label: string; icon: string; color: string }>) =>
      request<AssetType>(`/asset-types/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    remove: (id: string) => request<{ unassignedCount: number }>(`/asset-types/${id}`, { method: "DELETE" }),
  },

  files: {
    list: (params: {
      assetId?: string;
      category?: string;
      q?: string;
      unassigned?: boolean;
      page?: number;
      pageSize?: number;
    }) => request<Paginated<FileDocument>>(`/files${qs(params)}`),
    update: (id: string, data: { assetId?: string | null; category?: string; description?: string }) =>
      request<FileDocument>(`/files/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    downloadUrl: (id: string) => `${BASE}/files/${id}/download`,
  },

  tags: {
    list: () => request<(Tag & { _count: { media: number } })[]>("/tags"),
  },

  scan: {
    trigger: (target: "MEDIA" | "FILES") =>
      request<{ id: string }>("/scan", { method: "POST", body: JSON.stringify({ target }) }),
    recent: () => request<ScanRun[]>("/scan"),
    get: (id: string) => request<ScanRun>(`/scan/${id}`),
  },

  apiKeys: {
    list: () => request<ApiKey[]>("/api-keys"),
    create: (data: { label: string; scopes: ("read" | "write")[] }) =>
      request<ApiKeyCreated>("/api-keys", { method: "POST", body: JSON.stringify(data) }),
    revoke: (id: string) => request<void>(`/api-keys/${id}`, { method: "DELETE" }),
  },
};
