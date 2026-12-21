export type MediaKind = "PHOTO" | "VIDEO";
export type Role = "admin" | "viewer";

export interface AuthUser {
  username: string;
  role: Role;
}

export interface TotpChallenge {
  requiresTotp: true;
  challengeToken: string;
}

export type LoginResult = AuthUser | TotpChallenge;

export interface TotpSetup {
  secret: string;
  otpauthUrl: string;
}

export interface TotpStatus {
  enabled: boolean;
  recoveryCodesLeft: number;
}

export interface AuthSession {
  id: string;
  createdAt: string;
  expiresAt: string;
  current: boolean;
}

export interface UserAccount {
  id: string;
  username: string;
  role: Role;
  createdAt: string;
  totpEnabled?: boolean;
}

export interface SiteVisitReport {
  id: string;
  assetId: string;
  title: string;
  notes: string | null;
  fromDate: string | null;
  toDate: string | null;
  photoCount: number;
  createdAt: string;
  createdBy: string | null;
}

export interface AuditLogEntry {
  id: string;
  userId: string | null;
  username: string;
  action: string;
  targetType: string;
  targetId: string | null;
  detail: string | null;
  createdAt: string;
}

export interface SavedSearch {
  id: string;
  name: string;
  scope: string;
  params: string;
  createdAt: string;
}

export interface AssetType {
  id: string;
  key: string;
  label: string;
  icon: string | null;
  color: string | null;
}

export interface Asset {
  id: string;
  name: string;
  assetTypeId: string | null;
  assetType?: AssetType | null;
  description: string | null;
  lat: number | null;
  lon: number | null;
  address: string | null;
  parentId: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  inspectionIntervalDays: number | null;
  lastInspectedAt: string | null;
  serviceAreaGeoJson: string | null;
  parent?: { id: string; name: string } | null;
  _count?: { mediaItems: number; fileDocuments: number; children: number };
}

export interface ShareLink {
  id: string;
  token: string;
  kind: "asset" | "report";
  assetId: string | null;
  reportId: string | null;
  expiresAt: string;
  expired: boolean;
  createdAt: string;
  createdBy: string | null;
  url: string;
}

export interface TrashedMedia {
  id: string;
  fileName: string;
  relPath: string;
  kind: MediaKind;
  deletedAt: string;
}

export interface TrashedAsset {
  id: string;
  name: string;
  deletedAt: string;
}

export interface TrashedFile {
  id: string;
  fileName: string;
  relPath: string;
  fileSize: number;
  deletedAt: string;
}

export interface SystemStatus {
  alerts: { key: string; title: string; message: string; since: string }[];
  channels: { ntfy: boolean; email: boolean; emailTo: string | null };
  backups: { enabled: boolean; folder: string; hour: number; keep: number; files: { name: string; sizeBytes: number; createdAt: string }[] };
}

export interface PhotoTimes {
  toFix: number;
  fixed: number;
  fromCamera: number;
  fromServer: number;
  serverTimeZone: string;
  examples: { fileName: string; from: string; to: string }[];
}

export interface TrashResponse {
  media: TrashedMedia[];
  files: TrashedFile[];
  assets: TrashedAsset[];
  retentionDays: number;
}

export interface Inspection {
  id: string;
  assetId: string;
  inspectedAt: string;
  condition: number | null;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
  media: { id: string; fileName: string; kind: MediaKind; thumbnailPath: string | null; capturedAt: string | null }[];
}

export interface InspectionDue {
  id: string;
  name: string;
  inspectionIntervalDays: number;
  lastInspectedAt: string | null;
  createdAt: string;
  dueAt: string;
  overdue: boolean;
}

export interface StorageStats {
  totalMediaBytes: number;
  totalFileBytes: number;
  topAssets: { assetId: string; name: string; mediaBytes: number; fileBytes: number }[];
  mediaVolume: { freeBytes: number; totalBytes: number } | null;
  filesVolume: { freeBytes: number; totalBytes: number } | null;
}

export interface PublicShareAsset {
  kind: "asset";
  expiresAt: string;
  asset: { name: string; type: string | null; description: string | null; address: string | null };
  media: { id: string; fileName: string; kind: MediaKind; capturedAt: string | null; hasThumbnail: boolean }[];
  files: { id: string; fileName: string; category: string | null; fileSize: number }[];
}

export interface PublicShareReport {
  kind: "report";
  expiresAt: string;
  report: {
    title: string;
    notes: string | null;
    fromDate: string | null;
    toDate: string | null;
    photoCount: number;
    createdAt: string;
  };
}

export type PublicShare = PublicShareAsset | PublicShareReport;

export interface Tag {
  id: string;
  name: string;
}

export interface MediaItem {
  id: string;
  relPath: string;
  fileName: string;
  kind: MediaKind;
  fileSize: number;
  checksum: string | null;
  capturedAt: string | null;
  importedAt: string;
  modifiedAt: string;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  cameraMake: string | null;
  cameraModel: string | null;
  lensModel: string | null;
  gpsLat: number | null;
  gpsLon: number | null;
  gpsAltitude: number | null;
  locationName: string | null;
  address: string | null;
  thumbnailPath: string | null;
  assetId: string | null;
  asset?: Asset | null;
  needsReview: boolean;
  tags: { tag: Tag }[];
  aiDescription: string | null;
  aiSuggestedName: string | null;
  aiSuggestedAssetId: string | null;
  aiSuggestedAsset?: { id: string; name: string } | null;
  aiAnalyzedAt: string | null;
}

export interface MediaGeoItem {
  id: string;
  fileName: string;
  kind: MediaKind;
  gpsLat: number;
  gpsLon: number;
  capturedAt: string | null;
  locationName: string | null;
  asset: { id: string; name: string } | null;
}

export interface DuplicateGroup {
  checksum: string;
  count: number;
  items: MediaItem[];
}

export interface DuplicatesResponse {
  groups: DuplicateGroup[];
  totalDuplicateFiles: number;
  wastedBytes: number;
}

export interface FileDocument {
  id: string;
  relPath: string;
  fileName: string;
  fileSize: number;
  checksum: string | null;
  category: string | null;
  description: string | null;
  importedAt: string;
  modifiedAt: string;
  assetId: string | null;
  asset?: Asset | null;
  needsReview: boolean;
  revisionLabel: string | null;
  revisionOfId: string | null;
  ocrText: string | null;
  ocrRanAt: string | null;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ScanRun {
  id: string;
  target: "MEDIA" | "FILES";
  status: "RUNNING" | "SUCCEEDED" | "FAILED";
  startedAt: string;
  finishedAt: string | null;
  filesScanned: number;
  filesAdded: number;
  filesUpdated: number;
  filesRemoved: number;
  errors: string | null;
}

export interface ApiKey {
  id: string;
  label: string;
  keyPrefix: string;
  scopes: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface ApiKeyCreated extends ApiKey {
  key: string;
}

export interface DrawingPin {
  id: string;
  page: number;
  x: number;
  y: number;
  text: string;
  resolved: boolean;
  createdBy: string | null;
  createdAt: string;
  media: { id: string; fileName: string; thumbnailPath: string | null } | null;
}

export interface SearchResponse {
  query: string;
  assets: Asset[];
  media: MediaItem[];
  /** textMatch: the words around the match, when it was found inside the document. */
  files: (FileDocument & { textMatch: string | null })[];
  drawings: (Omit<Drawing, "file"> & { textMatch: string | null })[];
}

export interface AskSearchResponse extends SearchResponse {
  interpretation: { keywords: string[]; from?: string; to?: string };
}

export interface Stats {
  totalMedia: number;
  totalPhotos: number;
  totalVideos: number;
  unassignedMedia: number;
  needsReview: number;
  totalFiles: number;
  filesNeedReview: number;
  totalAssets: number;
  byAssetType: { id: string; label: string; color: string | null; _count: { assets: number } }[];
  aiEnabled: boolean;
  aiAnalyzed: number;
  aiSuggestionsPending: number;
  ocrEnabled: boolean;
  totalDrawings: number;
  totalDrawingSets: number;
}

export interface ActivityDay {
  date: string;
  media: number;
  files: number;
  drawings: number;
}

export interface ActivityStats {
  days: ActivityDay[];
  recentMedia: {
    id: string;
    fileName: string;
    kind: MediaKind;
    thumbnailPath: string | null;
    importedAt: string;
    capturedAt: string | null;
    asset: { id: string; name: string } | null;
  }[];
  recentDrawings: {
    id: string;
    title: string;
    drawingNumber: string | null;
    revision: string | null;
    createdAt: string;
    set: { id: string; name: string } | null;
  }[];
}

export interface CsvImportResult {
  created: number;
  updated: number;
  warnings: string[];
}

export interface Drawing {
  id: string;
  drawingNumber: string | null;
  title: string;
  revision: string | null;
  discipline: string | null;
  status: string | null;
  drawingDate: string | null;
  description: string | null;
  lat: number | null;
  lon: number | null;
  address: string | null;
  fileId: string | null;
  file: { id: string; fileName: string; relPath: string; fileSize: number } | null;
  setId: string | null;
  sheetNumber: number | null;
  set: { id: string; name: string; sheetCount: number } | null;
  assetTypes: { id: string; label: string; color: string | null }[];
  assets: { id: string; name: string }[];
  createdAt: string;
  updatedAt: string;
}

export interface DrawingDetail extends Drawing {
  revisions: { id: string; title: string; revision: string | null; status: string | null; drawingDate: string | null }[];
}

export interface DrawingFacets {
  disciplines: string[];
  statuses: string[];
  unlinkedFiles: number;
}

/** Writable drawing fields, as sent to create/update. */
export interface DrawingInput {
  title?: string;
  drawingNumber?: string | null;
  revision?: string | null;
  discipline?: string | null;
  status?: string | null;
  drawingDate?: string | null;
  description?: string | null;
  lat?: number | null;
  lon?: number | null;
  address?: string | null;
  fileId?: string | null;
  assetTypeIds?: string[];
  assetIds?: string[];
}

export interface NoteLink {
  id: string;
  url: string;
  label: string;
  assetId: string | null;
  drawingId: string | null;
  createdAt: string;
}

export type DrawingSetStatus = "processing" | "ready" | "failed";

export interface DrawingSet {
  id: string;
  name: string;
  description: string | null;
  status: DrawingSetStatus;
  sheetCount: number;
  progress: number;
  aiNamed: boolean;
  error: string | null;
  fileId: string | null;
  createdAt: string;
  updatedAt: string;
  _count?: { drawings: number };
}

export interface DrawingSetDetail extends DrawingSet {
  file: { id: string; fileName: string; relPath: string; fileSize: number } | null;
  drawings: Drawing[];
}
