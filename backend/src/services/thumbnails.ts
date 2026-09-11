import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { config } from "../config.js";

const THUMB_WIDTH = 480;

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
      .resize({ width: THUMB_WIDTH, withoutEnlargement: true })
      .jpeg({ quality: 78 })
      .toFile(outAbs);
    return outRel;
  } catch {
    return null;
  }
}

export function generateVideoThumbnail(
  sourcePath: string,
  relPath: string,
): Promise<string | null> {
  const outRel = relPath.replace(/\.[^.]+$/, ".jpg");
  const outAbs = path.join(config.thumbnailDir, outRel);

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
      "00:00:01",
      "-i",
      sourcePath,
      "-frames:v",
      "1",
      "-vf",
      `scale=${THUMB_WIDTH}:-1`,
      outAbs,
    ]);

    proc.on("error", () => resolve(null)); // ffmpeg not installed
    proc.on("close", async (code) => {
      if (code === 0) {
        resolve(outRel);
      } else {
        resolve(null);
      }
    });
  });
}
