import type {
  ApiKey,
  ApiKeyCreated,
  Asset,
  AssetType,
  AuditLogEntry,
  AuthSession,
  AskResponse,
  AuthUser,
  Defect,
  DefectSeverity,
  DefectStatus,
  NotificationStatus,
  StandardsTextSearch,
  TimelineEvent,
  CsvImportResult,
  DuplicatesResponse,
  FileDocument,
  InspectionDue,
  LoginResult,
  MediaGeoItem,
  MediaItem,
  Paginated,
  PublicShare,
  Role,
  SavedSearch,
  ScanRun,
  SearchResponse,
  ShareLink,
  SiteVisitReport,
  StandardsDocument,
  StandardsLibraryDocument,
  StandardsProfile,
  StandardsProfileSummary,
  Stats,
  StorageStats,
  Tag,
  TotpSetup,
  TotpStatus,
  TrashResponse,
  UserAccount,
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
  stats: Object.assign(() => request<Stats>("/stats"), {
    storage: () => request<StorageStats>("/stats/storage"),
  }),
  search: (q: string) => request<SearchResponse>(`/search${qs({ q })}`),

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
      enable: (code: string) => request<void>("/auth/2fa/enable", { method: "POST", body: JSON.stringify({ code }) }),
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
        notes?: string | null;
      },
    ) => request<MediaItem>(`/media/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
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
        throw new Error(`${res.status} ${res.statusText}: ${body}`);
      }
      return res.json() as Promise<CsvImportResult>;
    },
  },

  trash: {
    list: () => request<TrashResponse>("/trash"),
    empty: () => request<{ mediaPurged: number; assetsPurged: number; filesPurged: number; failed: number }>("/trash", { method: "DELETE" }),
    restoreMedia: (id: string) => request<void>(`/trash/media/${id}/restore`, { method: "POST" }),
    purgeMedia: (id: string) => request<void>(`/trash/media/${id}`, { method: "DELETE" }),
    restoreAsset: (id: string) => request<void>(`/trash/assets/${id}/restore`, { method: "POST" }),
    purgeAsset: (id: string) => request<void>(`/trash/assets/${id}`, { method: "DELETE" }),
    restoreFile: (id: string) => request<void>(`/trash/files/${id}/restore`, { method: "POST" }),
    purgeFile: (id: string) => request<void>(`/trash/files/${id}`, { method: "DELETE" }),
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
      needsReview?: boolean;
      page?: number;
      pageSize?: number;
    }) => request<Paginated<FileDocument>>(`/files${qs(params)}`),
    facets: () => request<{ folders: string[]; categories: string[] }>("/files/facets"),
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
    thumbnailUrl: (id: string) => `${BASE}/files/${id}/thumbnail`,
    previewUrl: (id: string) => `${BASE}/files/${id}/download?inline=1`,
    update: (
      id: string,
      data: { assetId?: string | null; category?: string; description?: string; revisionLabel?: string | null },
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

  users: {
    list: () => request<UserAccount[]>("/users"),
    create: (username: string, password: string, role: Role) =>
      request<UserAccount>("/users", { method: "POST", body: JSON.stringify({ username, password, role }) }),
    updateRole: (id: string, role: Role) =>
      request<UserAccount>(`/users/${id}/role`, { method: "PATCH", body: JSON.stringify({ role }) }),
    remove: (id: string) => request<void>(`/users/${id}`, { method: "DELETE" }),
  },

  backup: {
    url: () => `${BASE}/backup`,
    fullUrl: () => `${BASE}/backup?full=1`,
  },

  defects: {
    list: (params: { assetId?: string; mediaItemId?: string; status?: string } = {}) =>
      request<Defect[]>(`/defects${qs(params)}`),
    create: (data: {
      title: string;
      description?: string | null;
      severity?: DefectSeverity;
      status?: DefectStatus;
      assetId?: string | null;
      mediaItemId?: string | null;
    }) => request<Defect>("/defects", { method: "POST", body: JSON.stringify(data) }),
    update: (
      id: string,
      data: Partial<{ title: string; description: string | null; severity: DefectSeverity; status: DefectStatus; assetId: string | null }>,
    ) => request<Defect>(`/defects/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    remove: (id: string) => request<void>(`/defects/${id}`, { method: "DELETE" }),
  },

  timeline: (assetId: string) =>
    request<{ asset: { id: string; name: string }; events: TimelineEvent[] }>(`/assets/${assetId}/timeline`),

  ask: (question: string) => request<AskResponse>("/ask", { method: "POST", body: JSON.stringify({ question }) }),

  notifications: {
    status: () => request<NotificationStatus>("/notifications"),
    test: () => request<{ sent: string[]; errors: string[] }>("/notifications/test", { method: "POST" }),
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

  standards: {
    list: () => request<{ items: StandardsProfileSummary[] }>("/standards"),
    get: (id: string) => request<StandardsProfile>(`/standards/${id}`),
    create: (data: {
      slug: string;
      name: string;
      description?: string | null;
      extendsSlug?: string | null;
      abstract?: boolean;
      category?: string | null;
      jurisdiction?: string | null;
      rulesYaml?: string;
    }) => request<StandardsProfile>("/standards", { method: "POST", body: JSON.stringify(data) }),
    update: (
      id: string,
      data: Partial<{
        slug: string;
        name: string;
        description: string | null;
        extendsSlug: string | null;
        abstract: boolean;
        category: string | null;
        jurisdiction: string | null;
        rulesYaml: string;
      }>,
    ) => request<StandardsProfile>(`/standards/${id}`, { method: "PUT", body: JSON.stringify(data) }),
    remove: (id: string) => request<void>(`/standards/${id}`, { method: "DELETE" }),
    uploadDocument: async (id: string, file: File, description?: string): Promise<StandardsDocument> => {
      const form = new FormData();
      form.append("file", file);
      if (description) form.append("description", description);
      const res = await fetch(`${BASE}/standards/${id}/documents`, { method: "POST", body: form });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`${res.status} ${res.statusText}: ${body}`);
      }
      return res.json() as Promise<StandardsDocument>;
    },
    documents: () => request<{ items: StandardsLibraryDocument[] }>("/standard-documents"),
    /** Like uploadDocument, but reports byte progress (fetch can't) for large PDFs. */
    uploadDocumentWithProgress: (
      id: string,
      file: File,
      description: string | undefined,
      onProgress: (fraction: number) => void,
    ) =>
      new Promise<StandardsDocument>((resolve, reject) => {
        const form = new FormData();
        if (description) form.append("description", description);
        form.append("file", file);
        const xhr = new XMLHttpRequest();
        xhr.open("POST", `${BASE}/standards/${id}/documents`);
        xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
        xhr.onerror = () => reject(new Error("Network error"));
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) return resolve(JSON.parse(xhr.responseText));
          let message = `${xhr.status} ${xhr.statusText}`;
          try {
            message = JSON.parse(xhr.responseText).error ?? message;
          } catch {
            // non-JSON error body (e.g. a proxy page) — keep the status text
          }
          reject(new Error(message));
        };
        xhr.send(form);
      }),
    searchText: (q: string) => request<StandardsTextSearch>(`/standards/search${qs({ q })}`),
    reindexDocument: (id: string, docId: string) =>
      request<{ pagesWithText: number }>(`/standards/${id}/documents/${docId}/reindex`, { method: "POST" }),
    documentDownloadUrl: (id: string, docId: string) => `${BASE}/standards/${id}/documents/${docId}`,
    documentViewUrl: (id: string, docId: string) => `${BASE}/standards/${id}/documents/${docId}?inline=1`,
    removeDocument: (id: string, docId: string) =>
      request<void>(`/standards/${id}/documents/${docId}`, { method: "DELETE" }),
  },

  upload: async (
    file: Blob,
    opts: {
      assetId?: string;
      latitude?: number;
      longitude?: number;
      notes?: string;
      clientUploadId?: string;
      fileName?: string;
    } = {},
  ) => {
    const form = new FormData();
    // Fields first: not required by the server any more, but harmless.
    if (opts.assetId) form.append("assetId", opts.assetId);
    if (opts.latitude !== undefined) form.append("latitude", String(opts.latitude));
    if (opts.longitude !== undefined) form.append("longitude", String(opts.longitude));
    if (opts.notes) form.append("notes", opts.notes);
    if (opts.clientUploadId) form.append("clientUploadId", opts.clientUploadId);
    form.append("file", file, opts.fileName ?? (file instanceof File ? file.name : "upload.jpg"));
    const res = await fetch(`${BASE}/upload`, { method: "POST", body: form });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`${res.status} ${res.statusText}: ${body}`);
    }
    return res.json() as Promise<MediaItem>;
  },
};
