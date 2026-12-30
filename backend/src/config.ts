import path from "node:path";

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return ["1", "true", "yes", "on"].includes(value.toLowerCase());
}

export const config = {
  port: Number(process.env.PORT ?? 4000),

  // Root of the mounted media volume (photos/videos), e.g. the NAS media share.
  mediaRoot: process.env.MEDIA_ROOT ?? "/data/media",

  // Root of the mounted general files volume, e.g. the NAS files share.
  filesRoot: process.env.FILES_ROOT ?? "/data/files",

  // Local app data: sqlite db + generated thumbnail cache. Should be a
  // container volume of its own, separate from the NAS-backed volumes.
  dataDir: process.env.APP_DATA_DIR ?? "/data/app",

  get thumbnailDir() {
    return path.join(this.dataDir, "thumbnails");
  },

  get reportsDir() {
    return path.join(this.dataDir, "reports");
  },

  scanIntervalMinutes: Number(process.env.SCAN_INTERVAL_MINUTES ?? 60),
  scanOnStartup: bool(process.env.SCAN_ON_STARTUP, true),

  // Auto-match a photo to the nearest known asset when its GPS location is
  // within this many meters.
  assetMatchRadiusMeters: Number(process.env.ASSET_MATCH_RADIUS_METERS ?? 200),

  enableGeocoding: bool(process.env.ENABLE_GEOCODING, true),
  geocodeUserAgent:
    process.env.GEOCODE_USER_AGENT ?? "engineering-archive/0.1 (self-hosted)",
  geocodeEndpoint:
    process.env.GEOCODE_ENDPOINT ?? "https://nominatim.openstreetmap.org/reverse",

  corsOrigin: process.env.CORS_ORIGIN ?? "*",

  // How many reverse-proxy hops sit between the internet and this process,
  // used to work out the real client IP from X-Forwarded-For (which drives
  // the login rate limit and the audit log). The bundled nginx is one hop;
  // add one for every extra proxy in front of it (e.g. Nginx Proxy Manager
  // or Caddy = 2). Too high lets a client spoof its IP to dodge the rate
  // limit; too low buckets every visitor under the proxy's own address.
  trustProxyHops: Number(process.env.TRUST_PROXY_HOPS ?? 1),

  // WebUI login. The first account is bootstrapped from these on startup if
  // no users exist yet (see services/bootstrapAdmin.ts) — leave unset after
  // that, it's only consulted while the User table is empty.
  adminUsername: process.env.ADMIN_USERNAME ?? "",
  adminPassword: process.env.ADMIN_PASSWORD ?? "",
  sessionTtlDays: Number(process.env.SESSION_TTL_DAYS ?? 30),
  // Whether the session cookie is marked Secure. "true"/"false" are fixed;
  // "auto" marks it Secure only for requests that arrived over HTTPS (per
  // X-Forwarded-Proto from your reverse proxy), so one deployment can serve
  // both an HTTPS domain and plain-HTTP LAN access — a Secure cookie set over
  // HTTP is silently discarded by browsers, which looks like a login loop.
  cookieSecure: ((v) => (v === "auto" ? "auto" : bool(v, false)))(process.env.COOKIE_SECURE?.toLowerCase()) as
    | boolean
    | "auto",

  // Broad per-IP ceiling across the whole API — mainly a backstop against
  // scripted abuse, generous enough not to bother normal browsing.
  rateLimitMax: Number(process.env.RATE_LIMIT_MAX ?? 300),
  rateLimitWindow: process.env.RATE_LIMIT_WINDOW ?? "1 minute",
  // Much tighter limit specifically on login attempts (see routes/auth.ts) —
  // the actual brute-force defense.
  loginRateLimitMax: Number(process.env.LOGIN_RATE_LIMIT_MAX ?? 10),
  loginRateLimitWindow: process.env.LOGIN_RATE_LIMIT_WINDOW ?? "5 minutes",

  // Optional local vision-model analysis (see services/aiAnalysis.ts) —
  // off unless explicitly enabled, since it requires a reachable Ollama
  // instance with a vision-capable model pulled.
  aiVisionEnabled: bool(process.env.AI_VISION_ENABLED, false),
  // Tags for what is in each photo (see services/autoTags.ts). On whenever photos are described.
  autoTagEnabled: bool(process.env.AUTO_TAG_ENABLED, true),
  ollamaBaseUrl: process.env.OLLAMA_BASE_URL ?? "http://localhost:11434",
  ollamaVisionModel: process.env.OLLAMA_VISION_MODEL ?? "",

  // Thumbnail generation (see services/thumbnails.ts). Width is in pixels;
  // quality is the JPEG quality (1-100). Raise width/quality for sharper
  // previews at the cost of more disk space and slower scans.
  thumbnailWidth: Number(process.env.THUMBNAIL_WIDTH ?? 480),
  thumbnailQuality: Number(process.env.THUMBNAIL_QUALITY ?? 78),

  // Best-effort OCR of scanned documents/drawings in FILES_ROOT (see
  // services/ocr.ts) — off by default since it's slow (seconds per page)
  // and downloads a language model on first use. PDFs need `pdftoppm`
  // (poppler-utils, bundled in the Docker image) to rasterize pages first.
  ocrEnabled: bool(process.env.OCR_ENABLED, false),
  ocrMaxPdfPages: Number(process.env.OCR_MAX_PDF_PAGES ?? 3),

  // How long a soft-deleted media item/asset stays recoverable in the Trash
  // page before being permanently purged (file + row) on the next scan.
  trashRetentionDays: Number(process.env.TRASH_RETENTION_DAYS ?? 30),

  // The largest file the web app's own uploads take, in megabytes. They go up
  // in pieces (see services/chunkedUploads.ts), so size isn't limited by a
  // single request the way the plain multipart endpoints are (100 MB).
  uploadMaxMb: Number(process.env.UPLOAD_MAX_MB ?? 10240),

  // Nightly database backups (see services/backups.ts), written to the NAS by
  // default: the files volume, in a folder scans skip.
  backupEnabled: bool(process.env.BACKUP_ENABLED, true),
  backupDir: process.env.BACKUP_DIR || path.join(process.env.FILES_ROOT ?? "/data/files", "Siris Archive Backups"),
  backupHour: Number(process.env.BACKUP_HOUR ?? 2),
  backupKeep: Math.max(1, Number(process.env.BACKUP_KEEP ?? 30)),

  // Where alerts go (see services/alerts.ts). Either, both or neither.
  alertNtfyUrl: process.env.ALERT_NTFY_URL ?? "",
  alertNtfyToken: process.env.ALERT_NTFY_TOKEN ?? "",
  alertEmailTo: process.env.ALERT_EMAIL_TO ?? "",
  smtpHost: process.env.SMTP_HOST ?? "",
  smtpPort: Number(process.env.SMTP_PORT ?? 587),
  smtpUser: process.env.SMTP_USER ?? "",
  smtpPassword: process.env.SMTP_PASSWORD ?? "",
  smtpFrom: process.env.SMTP_FROM || process.env.SMTP_USER || "",

  // LAN-reachable base URL of this app (through the frontend's nginx proxy,
  // by default), used only in the generated OpenAPI spec's `servers` field
  // and in documentation links. Cosmetic — external callers pass their own
  // base_url when they register.
  publicBaseUrl: process.env.PUBLIC_BASE_URL ?? "http://localhost:8080",
};

export const PHOTO_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".heic",
  ".heif",
  ".tif",
  ".tiff",
  ".bmp",
  ".webp",
  ".gif",
]);

export const VIDEO_EXTENSIONS = new Set([
  ".mp4",
  ".mov",
  ".m4v",
  ".avi",
  ".mkv",
  ".3gp",
]);
