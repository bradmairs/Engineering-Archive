import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { FastifyRequest } from "fastify";
import { PHOTO_EXTENSIONS, VIDEO_EXTENSIONS } from "../config.js";
import { availableRelPath, normalizeFolder, OrganizeError, sanitizeBaseName } from "./fileOrganize.js";

export class UploadError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

class FileTooLarge extends Error {}

/**
 * Reads a multipart upload of one file onto the files volume. Text fields
 * must come before the file part; `fields.folder` (else `defaultFolder`) is
 * where it lands. Never overwrites (a clash gets "-2"…), refuses photos and
 * videos, and removes its partial file on any failure.
 */
export async function receiveFileUpload(req: FastifyRequest, defaultFolder: string) {
  const fields: Record<string, string> = {};
  let saved: { relPath: string; absPath: string } | null = null;

  try {
    for await (const part of req.parts()) {
      if (part.type !== "file") {
        fields[part.fieldname] = String(part.value);
        continue;
      }
      if (saved) {
        await part.toBuffer().catch(() => undefined);
        continue;
      }

      const ext = path.extname(part.filename || "").toLowerCase();
      if (PHOTO_EXTENSIONS.has(ext) || VIDEO_EXTENSIONS.has(ext)) {
        await part.toBuffer().catch(() => undefined);
        throw new UploadError(400, "Photos and videos go in through the media upload instead");
      }
      const folder = normalizeFolder(fields.folder?.trim() || defaultFolder);
      const baseName = sanitizeBaseName(path.basename(part.filename || "upload", ext));
      const target = await availableRelPath(folder, baseName, ext);

      await fs.mkdir(path.dirname(target.absPath), { recursive: true });
      saved = target;
      await pipeline(part.file, createWriteStream(target.absPath, { flags: "wx" }));
      if (part.file.truncated) throw new FileTooLarge();
    }
  } catch (err) {
    // EEXIST means another upload took the name first: that file isn't ours to remove.
    if (saved && (err as { code?: string }).code !== "EEXIST") await fs.rm(saved.absPath, { force: true });
    if (err instanceof OrganizeError) throw new UploadError(400, err.message);
    if (err instanceof FileTooLarge || (err as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") {
      throw new UploadError(413, "File is larger than the 100 MB upload limit");
    }
    throw err;
  }

  if (!saved) throw new UploadError(400, "No file uploaded (expected a 'file' part)");
  return { fields, saved };
}
