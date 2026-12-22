import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import type { FastifyRequest } from "fastify";
import { config, PHOTO_EXTENSIONS, VIDEO_EXTENSIONS } from "../config.js";
import { HttpError } from "../utils/httpError.js";

export function sanitizeSegment(input: string, fallback: string): string {
  const cleaned = input.replace(/[/\\:*?"<>|\x00-\x1f]/g, "_").trim().slice(0, 100);
  return cleaned.replace(/^\.+$/, "") || fallback;
}

export interface ReceivedMedia {
  fields: Record<string, string>;
  /** Name the sender gave the file ("" if none). */
  fileName: string;
  ext: string;
  kind: "PHOTO" | "VIDEO";
  tmpPath: string;
}

const discard = (tmpPath: string) => fs.rm(tmpPath, { force: true });

/**
 * Reads a multipart photo/video upload (fields in any order around the one
 * file) onto the media volume's hidden ".incoming" folder, which scans skip,
 * then hands it to `use` to validate and move into place. Whatever `use`
 * leaves behind, or any failure, is cleaned up.
 *
 * The file has to be written as it arrives: the parser can't move on to the
 * next part until this one is read, so putting it aside for later hangs the
 * request for anything bigger than a small buffer.
 */
export async function receiveMediaUpload<T>(req: FastifyRequest, use: (upload: ReceivedMedia) => Promise<T>): Promise<T> {
  if (!req.isMultipart()) throw new HttpError(400, "No file uploaded (expected a multipart form with a 'file' part)");
  const fields: Record<string, string> = {};
  let received: Omit<ReceivedMedia, "fields"> | null = null;
  const dir = path.join(config.mediaRoot, ".incoming");
  const tmpPath = path.join(dir, `${randomUUID()}.part`);

  try {
    for await (const part of req.parts()) {
      if (part.type !== "file") {
        fields[part.fieldname] = String(part.value);
        continue;
      }
      if (received) {
        part.file.resume(); // only the first file counts; read past the rest
        continue;
      }
      const ext = path.extname(part.filename || "").toLowerCase() || ".jpg";
      const kind = PHOTO_EXTENSIONS.has(ext) ? "PHOTO" : VIDEO_EXTENSIONS.has(ext) ? "VIDEO" : null;
      if (!kind) {
        part.file.resume();
        throw new HttpError(400, `Unsupported file type '${ext}'`);
      }
      await fs.mkdir(dir, { recursive: true });
      await pipeline(part.file, createWriteStream(tmpPath, { flags: "wx" }));
      if (part.file.truncated) throw new HttpError(413, "File is larger than the 100 MB upload limit");
      received = { fileName: part.filename || "", ext, kind, tmpPath };
    }
    if (!received) throw new HttpError(400, "No file uploaded (expected a 'file' part)");
    return await use({ ...received, fields });
  } catch (err) {
    if ((err as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") {
      throw new HttpError(413, "File is larger than the 100 MB upload limit");
    }
    throw err;
  } finally {
    await discard(tmpPath);
  }
}

/** Moves a received upload to its place on the media volume in one step, so a scan never sees half a file. */
export async function placeUpload(tmpPath: string, relPath: string) {
  const absPath = path.join(config.mediaRoot, relPath);
  await fs.mkdir(path.dirname(absPath), { recursive: true });
  await fs.rename(tmpPath, absPath);
  return { absPath, stat: await fs.stat(absPath) };
}
