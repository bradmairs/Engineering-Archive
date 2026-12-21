import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { decodeHeic } from "./heic.js";

const FFMPEG_TIMEOUT_MS = 120_000;
const PREVIEW_MAX_PX = 2560;

/**
 * Each thumbnail gets its own name. Deriving it from the source's path made
 * IMG_0001.HEIC and IMG_0001.MOV (every iPhone Live Photo) share one file and
 * overwrite each other's picture, as did a new file taking a renamed one's old name.
 */
async function newThumbnailPath(): Promise<{ rel: string; abs: string }> {
  const id = randomUUID();
  const rel = `${id.slice(0, 2)}/${id}.jpg`;
  const abs = path.join(config.thumbnailDir, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  return { rel, abs };
}

export const isHeic = (file: string) => /\.hei[cf]$/i.test(file);

/** An upright sharp image for any supported photo, HEIC included. */
async function openPhoto(sourcePath: string) {
  if (!isHeic(sourcePath)) return sharp(sourcePath, { failOn: "none" }).rotate(); // honor EXIF orientation
  const { width, height, pixels } = await decodeHeic(sourcePath);
  return sharp(pixels, { raw: { width, height, channels: 4 } });
}

/** Returns the relative thumbnail path (under config.thumbnailDir), or null on failure. */
export async function generatePhotoThumbnail(sourcePath: string): Promise<string | null> {
  try {
    const out = await newThumbnailPath();
    await (await openPhoto(sourcePath))
      .resize({ width: config.thumbnailWidth, withoutEnlargement: true })
      .jpeg({ quality: config.thumbnailQuality })
      .toFile(out.abs);
    return out.rel;
  } catch {
    return null;
  }
}

/**
 * @param durationSec The video's duration if already known (e.g. from
 * ffprobe metadata extraction), so the seek point can stay within it —
 * seeking to a fixed 1s into a clip shorter than that produces zero frames.
 * ffmpeg reports exit code 0 even then, so success is only trusted once the
 * output file is confirmed to actually exist with real content.
 *
 * Rotation is deliberately NOT handled here: ffmpeg auto-rotates by the
 * stream's display-matrix metadata by default, so portrait phone footage
 * stored "sideways" already comes out upright. An explicit transpose on top
 * of that rotated it a second time (verified: 360x640 upright became a
 * sideways 800x450 thumbnail).
 */
export async function generateVideoThumbnail(sourcePath: string, durationSec?: number): Promise<string | null> {
  const out = await newThumbnailPath().catch(() => null);
  if (!out) return null;
  const seekSeconds = durationSec !== undefined && durationSec > 0 ? Math.min(1, durationSec / 2) : 1;

  return new Promise((resolve) => {
    const args = ["-v", "error", "-y", "-ss", seekSeconds.toFixed(3), "-i", sourcePath, "-frames:v", "1"];
    const proc = spawn("ffmpeg", [...args, "-vf", `scale=${config.thumbnailWidth}:-1`, out.abs], {
      // Nothing reads ffmpeg's output. Left as pipes, a damaged video that
      // logs enough errors fills the buffer and ffmpeg — and the scan — hang.
      stdio: "ignore",
      timeout: FFMPEG_TIMEOUT_MS,
    });

    proc.on("error", () => resolve(null)); // ffmpeg not installed
    proc.on("close", async (code) => {
      if (code !== 0) {
        resolve(null);
        return;
      }
      // ffmpeg can exit 0 with zero frames encoded (e.g. seek point landed
      // past the last frame) — confirm the file actually has content.
      const size = await fs.stat(out.abs).then((s) => s.size, () => 0);
      resolve(size > 0 ? out.rel : null);
    });
  });
}

/** Deletes a thumbnail that no media item uses any more (older versions could leave two items sharing one). */
export async function removeThumbnail(relPath: string | null | undefined): Promise<void> {
  if (!relPath) return;
  if (await prisma.mediaItem.count({ where: { thumbnailPath: relPath } })) return;
  await fs.rm(path.join(config.thumbnailDir, relPath), { force: true }).catch(() => undefined);
}

const previewPath = (id: string) => path.join(config.dataDir, "previews", `${id}.jpg`);
const previewsInProgress = new Map<string, Promise<string>>();

/** A large JPEG for photo formats browsers can't show (HEIC, TIFF), made on first view and kept until the original changes. */
export async function photoPreview(item: { id: string; relPath: string }): Promise<string> {
  const running = previewsInProgress.get(item.id);
  if (running) return running;
  const job = (async () => {
    const source = path.join(config.mediaRoot, item.relPath);
    const out = previewPath(item.id);
    const [src, cached] = await Promise.all([fs.stat(source), fs.stat(out).catch(() => null)]);
    if (cached && cached.mtimeMs >= src.mtimeMs) return out;
    await fs.mkdir(path.dirname(out), { recursive: true });
    const tmp = `${out}.${randomUUID()}.tmp`;
    await (await openPhoto(source))
      .resize({ width: PREVIEW_MAX_PX, height: PREVIEW_MAX_PX, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toFile(tmp);
    await fs.rename(tmp, out);
    return out;
  })().finally(() => previewsInProgress.delete(item.id));
  previewsInProgress.set(item.id, job);
  return job;
}

export async function removePreview(id: string): Promise<void> {
  await fs.rm(previewPath(id), { force: true }).catch(() => undefined);
}
