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

export type DefectSeverity = "low" | "medium" | "high" | "critical";
export type DefectStatus = "open" | "monitoring" | "fixed";

export interface Defect {
  id: string;
  title: string;
  description: string | null;
  severity: DefectSeverity;
  status: DefectStatus;
  assetId: string | null;
  mediaItemId: string | null;
  lat: number | null;
  lon: number | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  createdBy: string | null;
  asset: { id: string; name: string } | null;
  mediaItem: { id: string; fileName: string; thumbnailPath: string | null; capturedAt: string | null } | null;
}

export interface TimelineEvent {
  type: "photo" | "video" | "file" | "report" | "defect" | "defect-fixed" | "activity";
  at: string;
  title: string;
  detail?: string | null;
  mediaId?: string;
  fileId?: string;
  reportId?: string;
  defectId?: string;
  hasThumbnail?: boolean;
}

export interface StandardsTextHit {
  documentId: string;
  filename: string;
  page: number;
  pageCount: number | null;
  snippet: string;
  score: number;
  profile: { id: string; slug: string; name: string };
}

export interface StandardsTextSearch {
  query: string;
  terms: string[];
  items: StandardsTextHit[];
  indexedDocuments: number;
}

export interface AskResponse {
  question: string;
  interpretation: {
    keywords: string[];
    asset: string | null;
    from: string | null;
    to: string | null;
    types: string[];
    usedAi: boolean;
  };
  aiEnabled: boolean;
  matchedAssets: { id: string; name: string }[];
  answer: string | null;
  media: {
    id: string;
    kind: MediaKind;
    fileName: string;
    capturedAt: string | null;
    description: string | null;
    hasThumbnail: boolean;
    asset: { id: string; name: string } | null;
  }[];
  files: {
    id: string;
    fileName: string;
    relPath: string;
    category: string | null;
    asset: { id: string; name: string } | null;
    snippet: string | null;
  }[];
  standards: StandardsTextHit[];
  defects: {
    id: string;
    title: string;
    severity: DefectSeverity;
    status: DefectStatus;
    asset: { id: string; name: string } | null;
    createdAt: string;
  }[];
}

export interface NotificationStatus {
  channels: { ntfy: boolean; webhook: boolean };
  lastCheckedAt: string | null;
}

export interface TrashedFile {
  id: string;
  fileName: string;
  relPath: string;
  category: string | null;
  deletedAt: string;
}

export interface TrashResponse {
  media: TrashedMedia[];
  assets: TrashedAsset[];
  files: TrashedFile[];
  retentionDays: number;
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
  notes?: string | null;
}

export interface MediaGeoItem {
  id: string;
  fileName: string;
  kind: MediaKind;
  gpsLat: number;
  gpsLon: number;
  capturedAt: string | null;
  locationName: string | null;
  thumbnailPath: string | null;
  assetId: string | null;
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

export interface SearchResponse {
  query: string;
  assets: Asset[];
  media: MediaItem[];
  files: FileDocument[];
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
}

export interface CsvImportResult {
  created: number;
  updated: number;
  warnings: string[];
}

export interface StandardsDocument {
  id: string;
  profileId: string;
  filename: string;
  fileSize: number;
  mimeType: string | null;
  description: string | null;
  uploadedAt: string;
}

export interface StandardsProfileSummary {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  extendsSlug: string | null;
  abstract: boolean;
  category: string | null;
  jurisdiction: string | null;
  rulesYaml: string;
  createdAt: string;
  updatedAt: string;
  documentCount: number;
  ruleCount: number;
  rulesValid: boolean;
}

export interface StandardsRule {
  id: string;
  parameter: string;
  value: unknown;
  title: string;
  document: string | null;
  clause: string | null;
  verified: boolean;
  note: string | null;
}

export interface StandardsProfileRef {
  id: string;
  slug: string;
  name: string;
}

export interface StandardsEffectiveRule extends StandardsRule {
  source: StandardsProfileRef;
  overrides: StandardsProfileRef | null;
}

export interface StandardsProfile extends Omit<StandardsProfileSummary, "documentCount" | "ruleCount" | "rulesValid"> {
  documents: StandardsDocument[];
  rules: StandardsRule[];
  rulesError: string | null;
  effectiveRules: StandardsEffectiveRule[];
  ancestors: StandardsProfileRef[];
  missingParent: string | null;
  warnings: string[];
  inheritedDocuments: (StandardsDocument & { profile: StandardsProfileRef })[];
  children: StandardsProfileRef[];
}

export interface StandardsLibraryDocument extends StandardsDocument {
  profile: StandardsProfileRef & { category: string | null; jurisdiction: string | null };
}
