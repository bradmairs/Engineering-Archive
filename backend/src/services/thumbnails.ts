import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { config } from "../config.js";

async function ensureDir(dir: string) {
  await fs.mkdir(dir, { recursive: true });
}

/** Returns the relative thumbnail path (under config.thumbnailDir), or null on failure. */
export async function generatePhotoThumbnail(
  sourcePath: string,
  relPath: string,
): Promise<string | null> {
  const outRel = relPath.replace(/\.[^.]+$/, ".jpg");
  const outAbs = path.join(config.thumbnailDir, outRel);
  try {
    await ensureDir(path.dirname(outAbs));
    await sharp(sourcePath, { failOn: "none" })
      .rotate() // honor EXIF orientation
      .resize({ width: config.thumbnailWidth, withoutEnlargement: true })
      .jpeg({ quality: config.thumbnailQuality })
      .toFile(outAbs);
    return outRel;
  } catch {
    return null;
  }
}

/** Builds the ffmpeg -vf filter that corrects for a video's rotation metadata before scaling. */
function rotationFilter(rotationDegrees: number | undefined): string {
  switch (rotationDegrees) {
    case 90:
      return "transpose=1,";
    case 180:
      return "hflip,vflip,";
    case 270:
      return "transpose=2,";
    default:
      return "";
  }
}

/**
 * @param durationSec The video's duration if already known (e.g. from
 * ffprobe metadata extraction), so the seek point can stay within it —
 * seeking to a fixed 1s into a clip shorter than that produces zero frames.
 * ffmpeg reports exit code 0 even then, so success is only trusted once the
 * output file is confirmed to actually exist with real content.
 * @param rotationDegrees Clockwise display rotation from the video's own
 * metadata (see metadata.ts's readRotation) — without correcting for this,
 * portrait phone/drone footage stored "sideways" (the common case) would
 * thumbnail sideways too.
 */
export function generateVideoThumbnail(
  sourcePath: string,
  relPath: string,
  durationSec?: number,
  rotationDegrees?: number,
): Promise<string | null> {
  const outRel = relPath.replace(/\.[^.]+$/, ".jpg");
  const outAbs = path.join(config.thumbnailDir, outRel);
  const seekSeconds =
    durationSec !== undefined && durationSec > 0 ? Math.min(1, durationSec / 2) : 1;

  return new Promise(async (resolve) => {
    try {
      await ensureDir(path.dirname(outAbs));
    } catch {
      resolve(null);
      return;
    }

    const proc = spawn("ffmpeg", [
      "-y",
      "-ss",
      seekSeconds.toFixed(3),
      "-i",
      sourcePath,
      "-frames:v",
      "1",
      "-vf",
      `${rotationFilter(rotationDegrees)}scale=${config.thumbnailWidth}:-1`,
      outAbs,
    ]);

    proc.on("error", () => resolve(null)); // ffmpeg not installed
    proc.on("close", async (code) => {
      if (code !== 0) {
        resolve(null);
        return;
      }
      // ffmpeg can exit 0 with zero frames encoded (e.g. seek point landed
      // past the last frame) — confirm the file actually has content.
      const size = await fs.stat(outAbs).then((s) => s.size, () => 0);
      resolve(size > 0 ? outRel : null);
    });
  });
}
