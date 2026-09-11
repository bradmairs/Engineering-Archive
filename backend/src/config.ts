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
