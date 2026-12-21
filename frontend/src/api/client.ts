import type {
  ActivityStats,
  ApiKey,
  ApiKeyCreated,
  Asset,
  AskSearchResponse,
  AssetType,
  AuditLogEntry,
  AuthSession,
  AuthUser,
  CsvImportResult,
  Drawing,
  DrawingDetail,
  DrawingFacets,
  DrawingInput,
  DrawingSet,
  DrawingSetDetail,
  DuplicatesResponse,
  FileDocument,
  InspectionDue,
  LoginResult,
  MediaGeoItem,
  MediaItem,
  NoteLink,
  PhotoTimes,
  Paginated,
  PublicShare,
  Role,
  SavedSearch,
  ScanRun,
  SearchResponse,
  ShareLink,
  SiteVisitReport,
  Stats,
  SystemStatus,
  StorageStats,
  Tag,
  TotpSetup,
  TotpStatus,
  TrashResponse,
  UserAccount,
} from "./types";

const BASE = "/api";

/** A failed request, with its status so callers can tell "not signed in" from "server unreachable". */
export class ApiError extends Error {
  constructor(
    public status: number,
    statusText: string,
    body: string,
  ) {
    super(`${status} ${statusText}: ${body}`);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  // Fastify's JSON body parser rejects a request declaring
  // Content-Type: application/json with an empty body (FST_ERR_CTP_EMPTY_JSON_BODY)
  // — only set it when there's actually a body to send.
  const headers = init?.body !== undefined ? { "Content-Type": "application/json", ...init.headers } : init?.headers;
  const res = await fetch(`${BASE}${path}`, { ...init, headers });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new ApiError(res.status, res.statusText, body);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

/** The server's `{ error }` message from a failed request, or the fallback. */
export function apiErrorMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : "";
  try {
    const message = JSON.parse(raw.slice(raw.indexOf("{"))).error;
    if (typeof message === "string" && message) return message;
  } catch {
    // not a JSON error body
  }
  return fallback;
}

function qs(params: Record<string, string | number | boolean | undefined>): string {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== "");
  if (!entries.length) return "";
  return "?" + new URLSearchParams(entries.map(([k, v]) => [k, String(v)])).toString();
}

export const api = {
  stats: Object.assign(() => request<Stats>("/stats"), {
    storage: () => request<StorageStats>("/stats/storage"),
    activity: (days = 30) =>
      request<ActivityStats>(`/stats/activity${qs({ days, tzOffset: new Date().getTimezoneOffset() })}`),
  }),
  search: (q: string) => request<SearchResponse>(`/search${qs({ q })}`),
  askSearch: (question: string) => request<AskSearchResponse>(`/search/ask${qs({ question })}`),

  auth: {
    me: () => request<AuthUser>("/auth/me"),
    login: (username: string, password: string) =>
      request<LoginResult>("/auth/login", { method: "POST", body: JSON.stringify({ username, password }) }),
    verifyTotp: (challengeToken: string, code: string) =>
      request<AuthUser>("/auth/login/verify-totp", {
        method: "POST",
        body: JSON.stringify({ challengeToken, code }),
      }),
    logout: () => request<void>("/auth/logout", { method: "POST" }),
    changePassword: (currentPassword: string, newPassword: string) =>
      request<void>("/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword }),
      }),
    sessions: {
      list: () => request<AuthSession[]>("/auth/sessions"),
      revoke: (id: string) => request<void>(`/auth/sessions/${id}`, { method: "DELETE" }),
    },
    totp: {
      status: () => request<TotpStatus>("/auth/2fa/status"),
      setup: () => request<TotpSetup>("/auth/2fa/setup", { method: "POST" }),
      enable: (code: string) => request<{ recoveryCodes: string[] }>("/auth/2fa/enable", { method: "POST", body: JSON.stringify({ code }) }),
      newRecoveryCodes: (password: string) =>
        request<{ recoveryCodes: string[] }>("/auth/2fa/recovery-codes", { method: "POST", body: JSON.stringify({ password }) }),
      disable: (password: string) =>
        request<void>("/auth/2fa/disable", { method: "POST", body: JSON.stringify({ password }) }),
    },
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
    update: (
      id: string,
      data: {
        assetId?: string | null;
        needsReview?: boolean;
        tagNames?: string[];
        gpsLat?: number;
        gpsLon?: number;
      },
    ) => request<MediaItem>(`/media/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    thumbnailUrl: (id: string) => `${BASE}/media/${id}/thumbnail`,
    originalUrl: (id: string) => `${BASE}/media/${id}/original`,
    /** A photo any browser can show: HEIC and TIFF arrive as JPEG. */
    previewUrl: (id: string) => `${BASE}/media/${id}/preview`,
    duplicates: () => request<DuplicatesResponse>("/media/duplicates"),
    geo: (params: { assetId?: string } = {}) =>
      request<{ items: MediaGeoItem[] }>(`/media/geo${qs(params)}`),
    remove: (id: string) => request<void>(`/media/${id}`, { method: "DELETE" }),
    analyze: (id: string) => request<MediaItem>(`/media/${id}/analyze`, { method: "POST" }),
    applySuggestedName: (id: string) =>
      request<MediaItem>(`/media/${id}/apply-suggested-name`, { method: "POST" }),
    rename: (id: string, name: string) =>
      request<MediaItem>(`/media/${id}/rename`, { method: "POST", body: JSON.stringify({ name }) }),
    bulkAssign: (ids: string[], assetId: string | null) =>
      request<{ count: number }>("/media/bulk-assign", { method: "POST", body: JSON.stringify({ ids, assetId }) }),
    bulkTag: (ids: string[], tagNames: string[]) =>
      request<{ count: number }>("/media/bulk-tag", { method: "POST", body: JSON.stringify({ ids, tagNames }) }),
    bulkDelete: (ids: string[]) =>
      request<{ count: number }>("/media/bulk-delete", { method: "POST", body: JSON.stringify({ ids }) }),
    exportCsvUrl: (params: Record<string, string | number | boolean | undefined> = {}) =>
      `${BASE}/media/export.csv${qs(params)}`,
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
    exportCsvUrl: () => `${BASE}/assets/export.csv`,
    markInspected: (id: string) => request<Asset>(`/assets/${id}/mark-inspected`, { method: "POST" }),
    inspectionsDue: () => request<InspectionDue[]>("/assets/inspections-due"),
    importCsv: async (file: File): Promise<CsvImportResult> => {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`${BASE}/assets/import.csv`, { method: "POST", body: form });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new ApiError(res.status, res.statusText, body);
      }
      return res.json() as Promise<CsvImportResult>;
    },
  },

  trash: {
    list: () => request<TrashResponse>("/trash"),
    empty: () => request<{ mediaPurged: number; filesPurged: number; assetsPurged: number; failed: number }>("/trash", { method: "DELETE" }),
    restoreMedia: (id: string) => request<void>(`/trash/media/${id}/restore`, { method: "POST" }),
    purgeMedia: (id: string) => request<void>(`/trash/media/${id}`, { method: "DELETE" }),
    restoreFile: (id: string) => request<void>(`/trash/files/${id}/restore`, { method: "POST" }),
    purgeFile: (id: string) => request<void>(`/trash/files/${id}`, { method: "DELETE" }),
    restoreAsset: (id: string) => request<void>(`/trash/assets/${id}/restore`, { method: "POST" }),
    purgeAsset: (id: string) => request<void>(`/trash/assets/${id}`, { method: "DELETE" }),
  },

  shareLinks: {
    list: (params: { assetId?: string; reportId?: string } = {}) =>
      request<ShareLink[]>(`/share-links${qs(params)}`),
    create: (data: { kind: "asset" | "report"; assetId?: string; reportId?: string; expiresInDays?: number }) =>
      request<ShareLink>("/share-links", { method: "POST", body: JSON.stringify(data) }),
    remove: (id: string) => request<void>(`/share-links/${id}`, { method: "DELETE" }),
  },

  publicShare: {
    get: (token: string) => request<PublicShare>(`/public/share/${token}`),
    reportDownloadUrl: (token: string) => `${BASE}/public/share/${token}/report.pdf`,
    mediaThumbnailUrl: (token: string, mediaId: string) =>
      `${BASE}/public/share/${token}/media/${mediaId}/thumbnail`,
    mediaOriginalUrl: (token: string, mediaId: string) =>
      `${BASE}/public/share/${token}/media/${mediaId}/original`,
    fileDownloadUrl: (token: string, fileId: string) => `${BASE}/public/share/${token}/files/${fileId}/download`,
  },

  reports: {
    create: (assetId: string, data: { from?: string; to?: string; notes?: string; title?: string }) =>
      request<SiteVisitReport>(`/assets/${assetId}/report`, { method: "POST", body: JSON.stringify(data) }),
    list: (assetId: string) => request<SiteVisitReport[]>(`/site-visit-reports${qs({ assetId })}`),
    remove: (id: string) => request<void>(`/site-visit-reports/${id}`, { method: "DELETE" }),
    downloadUrl: (id: string) => `${BASE}/site-visit-reports/${id}/download`,
  },

  assetTypes: {
    list: () => request<AssetType[]>("/asset-types"),
    create: (data: { key: string; label: string; icon?: string; color?: string }) =>
      request<AssetType>("/asset-types", { method: "POST", body: JSON.stringify(data) }),
    update: (id: string, data: { label?: string; color?: string }) =>
      request<AssetType>(`/asset-types/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    remove: (id: string) => request<{ unassignedCount: number }>(`/asset-types/${id}`, { method: "DELETE" }),
  },

  files: {
    list: (params: {
      assetId?: string;
      category?: string;
      q?: string;
      unassigned?: boolean;
      needsReview?: boolean;
      page?: number;
      pageSize?: number;
    }) => request<Paginated<FileDocument>>(`/files${qs(params)}`),
    facets: () => request<{ folders: string[]; categories: string[] }>("/files/facets"),
    aiSummary: (id: string) => request<{ summary: string }>(`/files/${id}/ai/summary`, { method: "POST" }),
    aiDrawingDetails: (id: string) =>
      request<{ suggestion: Partial<Record<"title" | "drawingNumber" | "revision" | "discipline" | "status" | "drawingDate" | "description", string>> }>(
        `/files/${id}/ai/drawing-details`,
        { method: "POST" },
      ),
    upload: async (
      file: File,
      opts: { folder?: string; assetId?: string; category?: string; description?: string } = {},
    ) => {
      // Text fields go before the file: the server reads `folder` before it writes the file.
      const form = new FormData();
      for (const [key, value] of Object.entries(opts)) if (value) form.append(key, value);
      form.append("file", file);
      const res = await fetch(`${BASE}/files/upload`, { method: "POST", body: form });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new ApiError(res.status, res.statusText, body);
      }
      return res.json() as Promise<FileDocument>;
    },
    organize: (
      id: string,
      data: {
        baseName?: string;
        folder?: string;
        category?: string;
        assetId?: string | null;
        description?: string | null;
        needsReview?: boolean;
      },
    ) => request<FileDocument>(`/files/${id}/organize`, { method: "POST", body: JSON.stringify(data) }),
    bulkOrganize: (data: { ids: string[]; folder?: string; category?: string; assetId?: string | null }) =>
      request<{ results: { id: string; ok: boolean; relPath?: string; error?: string }[] }>("/files/bulk-organize", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    suggestName: (id: string) => request<{ suggestedName: string }>(`/files/${id}/suggest-name`, { method: "POST" }),
    remove: (id: string) => request<void>(`/files/${id}`, { method: "DELETE" }),
    previewUrl: (id: string) => `${BASE}/files/${id}/download?inline=1`,
    update: (
      id: string,
      data: {
        assetId?: string | null;
        category?: string | null;
        description?: string | null;
        revisionLabel?: string | null;
      },
    ) => request<FileDocument>(`/files/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    downloadUrl: (id: string) => `${BASE}/files/${id}/download`,
    revisions: (id: string) => request<FileDocument[]>(`/files/${id}/revisions`),
    linkRevision: (id: string, rootId: string) =>
      request<FileDocument>(`/files/${id}/link-revision`, { method: "POST", body: JSON.stringify({ rootId }) }),
    unlinkRevision: (id: string) => request<FileDocument>(`/files/${id}/link-revision`, { method: "DELETE" }),
    runOcr: (id: string) => request<FileDocument>(`/files/${id}/ocr`, { method: "POST" }),
    exportCsvUrl: (params: Record<string, string | number | boolean | undefined> = {}) =>
      `${BASE}/files/export.csv${qs(params)}`,
  },

  tags: {
    list: () => request<(Tag & { _count: { media: number } })[]>("/tags"),
  },

  scan: {
    trigger: (target: "MEDIA" | "FILES", allowMassRemoval = false) =>
      request<{ id: string }>("/scan", { method: "POST", body: JSON.stringify({ target, allowMassRemoval }) }),
    recent: () => request<ScanRun[]>("/scan"),
    get: (id: string) => request<ScanRun>(`/scan/${id}`),
  },

  apiKeys: {
    list: () => request<ApiKey[]>("/api-keys"),
    create: (data: { label: string; scopes: ("read" | "write")[] }) =>
      request<ApiKeyCreated>("/api-keys", { method: "POST", body: JSON.stringify(data) }),
    revoke: (id: string) => request<void>(`/api-keys/${id}`, { method: "DELETE" }),
  },

  users: {
    list: () => request<UserAccount[]>("/users"),
    create: (username: string, password: string, role: Role) =>
      request<UserAccount>("/users", { method: "POST", body: JSON.stringify({ username, password, role }) }),
    updateRole: (id: string, role: Role) =>
      request<UserAccount>(`/users/${id}/role`, { method: "PATCH", body: JSON.stringify({ role }) }),
    reset2fa: (id: string) => request<void>(`/users/${id}/reset-2fa`, { method: "POST" }),
    remove: (id: string) => request<void>(`/users/${id}`, { method: "DELETE" }),
  },

  system: {
    get: () => request<SystemStatus>("/system"),
    backUp: () => request<{ name: string }>("/system/backup", { method: "POST" }),
    testAlert: () => request<{ errors: string[] }>("/system/test-alert", { method: "POST" }),
    photoTimes: () => request<PhotoTimes>("/system/photo-times"),
    fixPhotoTimes: () => request<PhotoTimes>("/system/photo-times", { method: "POST" }),
  },

  backup: {
    url: () => `${BASE}/backup`,
  },

  auditLog: {
    list: (params: { targetType?: string; targetId?: string; page?: number; pageSize?: number } = {}) =>
      request<Paginated<AuditLogEntry>>(`/audit-log${qs(params)}`),
  },

  savedSearches: {
    list: (scope: string) => request<SavedSearch[]>(`/saved-searches${qs({ scope })}`),
    create: (name: string, scope: string, params: Record<string, unknown>) =>
      request<SavedSearch>("/saved-searches", { method: "POST", body: JSON.stringify({ name, scope, params }) }),
    remove: (id: string) => request<void>(`/saved-searches/${id}`, { method: "DELETE" }),
  },


  noteLinks: {
    list: (target: { assetId?: string; drawingId?: string }) => request<NoteLink[]>(`/note-links${qs(target)}`),
    create: (data: { assetId?: string; drawingId?: string; url: string; label?: string }) =>
      request<NoteLink>("/note-links", { method: "POST", body: JSON.stringify(data) }),
    remove: (id: string) => request<void>(`/note-links/${id}`, { method: "DELETE" }),
  },
  drawings: {
    list: (params: { q?: string; assetTypeId?: string; assetId?: string; discipline?: string; status?: string } = {}) =>
      request<Drawing[]>(`/drawings${qs(params)}`),
    get: (id: string) => request<DrawingDetail>(`/drawings/${id}`),
    facets: () => request<DrawingFacets>("/drawings/facets"),
    availableFiles: (q?: string) =>
      request<{ id: string; fileName: string; relPath: string; category: string | null }[]>(
        `/drawings/available-files${qs({ q })}`,
      ),
    create: (data: DrawingInput) => request<Drawing>("/drawings", { method: "POST", body: JSON.stringify(data) }),
    update: (id: string, data: DrawingInput) =>
      request<Drawing>(`/drawings/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    remove: (id: string) => request<void>(`/drawings/${id}`, { method: "DELETE" }),
    importFiles: () => request<{ created: number }>("/drawings/import-files", { method: "POST" }),
    upload: async (file: File, data: DrawingInput, folder?: string) => {
      // Fields before the file: the server reads them before writing it.
      const form = new FormData();
      form.append("data", JSON.stringify(data));
      if (folder) form.append("folder", folder);
      form.append("file", file);
      const res = await fetch(`${BASE}/drawings/upload`, { method: "POST", body: form });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new ApiError(res.status, res.statusText, body);
      }
      // A multi-sheet PDF comes back as a drawing set being split (kind: "set"), not a single drawing.
      return res.json() as Promise<Drawing | (DrawingSet & { kind: "set" })>;
    },
  },
  drawingSets: {
    list: () => request<DrawingSet[]>("/drawing-sets"),
    get: (id: string) => request<DrawingSetDetail>(`/drawing-sets/${id}`),
    upload: async (file: File, links: { assetTypeIds?: string[]; assetIds?: string[] }) => {
      const form = new FormData();
      form.append("data", JSON.stringify(links));
      form.append("file", file);
      const res = await fetch(`${BASE}/drawing-sets/upload`, { method: "POST", body: form });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new ApiError(res.status, res.statusText, body);
      }
      return res.json() as Promise<DrawingSetDetail>;
    },
    update: (
      id: string,
      data: {
        name?: string;
        description?: string | null;
        renameFiles?: boolean;
        assetTypeIds?: string[];
        assetIds?: string[];
        drawings?: ({ id: string } & DrawingInput)[];
      },
    ) => request<DrawingSetDetail>(`/drawing-sets/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    renameWithAi: (id: string) => request<DrawingSetDetail>(`/drawing-sets/${id}/rename-with-ai`, { method: "POST" }),
    remove: (id: string) => request<void>(`/drawing-sets/${id}`, { method: "DELETE" }),
  },
  upload: async (file: File, opts: { assetId?: string; latitude?: number; longitude?: number } = {}) => {
    const form = new FormData();
    form.append("file", file);
    if (opts.assetId) form.append("assetId", opts.assetId);
    if (opts.latitude !== undefined) form.append("latitude", String(opts.latitude));
    if (opts.longitude !== undefined) form.append("longitude", String(opts.longitude));
    const res = await fetch(`${BASE}/upload`, { method: "POST", body: form });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new ApiError(res.status, res.statusText, body);
    }
    return res.json() as Promise<MediaItem>;
  },
};
