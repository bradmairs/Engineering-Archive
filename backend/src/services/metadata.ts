import { spawn } from "node:child_process";
import exifr from "exifr";
import sharp from "sharp";

export interface ExtractedMetadata {
  capturedAt?: Date;
  width?: number;
  height?: number;
  durationSec?: number;
  cameraMake?: string;
  cameraModel?: string;
  lensModel?: string;
  gpsLat?: number;
  gpsLon?: number;
  gpsAltitude?: number;
  /** Video only: display rotation in degrees clockwise (0/90/180/270), from ffprobe's rotation metadata. */
  rotationDegrees?: number;
  raw?: Record<string, unknown>;
}

/** A usable Date, or undefined: an unparseable one would otherwise fail the whole import. */
function validDate(value: unknown): Date | undefined {
  if (value === undefined || value === null) return undefined;
  const date = new Date(value as string | number | Date);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/**
 * EXIF times are the camera's wall clock with no zone, which exifr reads in
 * the server's time zone. Phones also record their UTC offset; with it the
 * moment is exact wherever the server runs. Without it, the TZ setting decides.
 */
export function applyExifOffset(date: Date | undefined, offset: unknown): Date | undefined {
  const m = typeof offset === "string" ? /^([+-])(\d{2}):(\d{2})$/.exec(offset.trim()) : null;
  if (!date || !m) return date;
  const minutes = (Number(m[2]) * 60 + Number(m[3])) * (m[1] === "-" ? -1 : 1);
  const wallClock = Date.UTC(
    date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds(),
  );
  return new Date(wallClock - minutes * 60_000);
}

/** Dimensions as displayed, from the image itself, for photos whose metadata doesn't say (screenshots, edited copies). */
async function imageSize(filePath: string): Promise<{ width?: number; height?: number }> {
  const m = await sharp(filePath).metadata().catch(() => null);
  if (!m) return {};
  return (m.orientation ?? 1) >= 5 ? { width: m.height, height: m.width } : { width: m.width, height: m.height };
}

export async function extractPhotoMetadata(filePath: string): Promise<ExtractedMetadata> {
  try {
    const data = await exifr.parse(filePath, {
      gps: true,
      tiff: true,
      exif: true,
      iptc: true,
      xmp: true,
    });
    if (!data) return imageSize(filePath);

    const capturedAt =
      applyExifOffset(validDate(data.DateTimeOriginal), data.OffsetTimeOriginal ?? data.OffsetTime) ??
      applyExifOffset(validDate(data.CreateDate), data.OffsetTimeDigitized ?? data.OffsetTime) ??
      applyExifOffset(validDate(data.ModifyDate), data.OffsetTime);
    let width = data.ExifImageWidth ?? data.ImageWidth;
    let height = data.ExifImageHeight ?? data.ImageHeight;
    if (!Number.isInteger(width) || !Number.isInteger(height)) ({ width, height } = await imageSize(filePath));

    return {
      capturedAt,
      width,
      height,
      cameraMake: data.Make,
      cameraModel: data.Model,
      lensModel: data.LensModel,
      gpsLat: typeof data.latitude === "number" ? data.latitude : undefined,
      gpsLon: typeof data.longitude === "number" ? data.longitude : undefined,
      gpsAltitude: data.GPSAltitude,
      raw: data,
    };
  } catch (err) {
    return { raw: { error: String(err) } };
  }
}

interface FfprobeStream {
  codec_type?: string;
  width?: number;
  height?: number;
  tags?: Record<string, string>;
  // Modern ffmpeg reports rotation here (a signed "rotation" field, e.g.
  // -90) instead of the older, now-deprecated tags.rotate string.
  side_data_list?: { rotation?: number }[];
}

/** Normalizes ffprobe's rotation value (which can be negative, e.g. -90) to one of 0/90/180/270 clockwise. */
function normalizeRotation(degrees: number): number {
  return ((Math.round(degrees / 90) * 90) % 360 + 360) % 360;
}

function readRotation(stream: FfprobeStream | undefined): number | undefined {
  if (!stream) return undefined;
  const sideData = stream.side_data_list?.find((d) => typeof d.rotation === "number");
  if (sideData?.rotation !== undefined) return normalizeRotation(-sideData.rotation);
  const tagRotate = stream.tags?.rotate;
  if (tagRotate) return normalizeRotation(Number(tagRotate));
  return undefined;
}

interface FfprobeOutput {
  format?: {
    duration?: string;
    tags?: Record<string, string>;
  };
  streams?: FfprobeStream[];
}

function runFfprobe(filePath: string): Promise<FfprobeOutput | null> {
  return new Promise((resolve) => {
    const proc = spawn("ffprobe", [
      "-v",
      "quiet",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      filePath,
    ], { stdio: ["ignore", "pipe", "ignore"], timeout: 60_000 });

    let stdout = "";
    proc.stdout.on("data", (chunk) => (stdout += chunk));
    proc.on("error", () => resolve(null)); // ffprobe not installed
    proc.on("close", (code) => {
      if (code !== 0 || !stdout) {
        resolve(null);
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch {
        resolve(null);
      }
    });
  });
}

// Parses Apple QuickTime's ISO 6709 location tag, e.g. "+37.3318-122.0312+015.000/"
function parseIso6709(value: string): { lat: number; lon: number; alt?: number } | null {
  const match = value.match(
    /^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)(?:([+-]\d+(?:\.\d+)?))?/,
  );
  if (!match) return null;
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  const alt = match[3] !== undefined ? Number(match[3]) : undefined;
  if (Number.isNaN(lat) || Number.isNaN(lon)) return null;
  return { lat, lon, alt };
}

export async function extractVideoMetadata(filePath: string): Promise<ExtractedMetadata> {
  const probe = await runFfprobe(filePath);
  if (!probe) return {};

  const videoStream = probe.streams?.find((s) => s.codec_type === "video");
  const tags = { ...(probe.format?.tags ?? {}), ...(videoStream?.tags ?? {}) };

  const dateStr = tags.creation_time;
  const location = tags.location || tags["com.apple.quicktime.location.ISO6709"];
  const gps = location ? parseIso6709(location) : null;

  // Phone footage is usually stored landscape with a 90/270 display rotation;
  // report the dimensions as they're displayed so a portrait clip reads
  // portrait rather than landscape.
  const rotation = readRotation(videoStream);
  const swap = rotation === 90 || rotation === 270;
  return {
    capturedAt: validDate(dateStr),
    width: swap ? videoStream?.height : videoStream?.width,
    height: swap ? videoStream?.width : videoStream?.height,
    durationSec: Number(probe.format?.duration) || undefined,
    gpsLat: gps?.lat,
    gpsLon: gps?.lon,
    gpsAltitude: gps?.alt,
    rotationDegrees: readRotation(videoStream),
    raw: { format: probe.format, tags },
  };
}
