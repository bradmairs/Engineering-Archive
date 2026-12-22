import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { FastifyRequest } from "fastify";
import { config, PHOTO_EXTENSIONS, VIDEO_EXTENSIONS } from "../config.js";
import { prisma } from "../db.js";
import { HttpError } from "../utils/httpError.js";
import { volumeOnline } from "../utils/volume.js";
import { availableRelPath, normalizeFolder, OrganizeError, sanitizeBaseName } from "./fileOrganize.js";
import { logAction } from "./audit.js";
import { sha1File } from "./checksum.js";
import { saveDrawing, saveDrawingSet, saveFile, saveMedia } from "./saveUpload.js";

/**
 * Uploads in pieces, so a large video survives a dropped connection: the
 * browser asks how much has arrived and carries on from there. The bytes sit
 * in the target volume's ".incoming" folder (scans skip it); how many have
 * arrived is simply that file's size, so there's nothing to get out of step.
 */
export const CHUNK_SIZE = 8 * 1024 * 1024;

export type UploadKind = "media" | "file" | "drawing" | "drawing-set";
const KINDS: UploadKind[] = ["media", "file", "drawing", "drawing-set"];

interface Upload {
  id: string;
  userId: string;
  kind: UploadKind;
  fileName: string;
  size: number;
  fields: Record<string, string>;
  /** From a synced device: the id it already uses for this item, and the sha1 the bytes must have. */
  recordId?: string;
  sha1?: string;
  /** Set once finished, so asking again (the first answer got lost) returns the same thing. */
  result?: unknown;
}

const stateDir = () => path.join(config.dataDir, "uploads");
const statePath = (id: string) => path.join(stateDir(), `${id}.json`);
const rootOf = (kind: UploadKind) => (kind === "media" ? config.mediaRoot : config.filesRoot);
const partPath = (u: Upload) => path.join(rootOf(u.kind), ".incoming", `${u.id}.part`);
const received = (u: Upload) => fs.stat(partPath(u)).then((s) => s.size, () => 0);

async function saveState(u: Upload) {
  const tmp = `${statePath(u.id)}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(u));
  await fs.rename(tmp, statePath(u.id));
}

async function load(id: string, userId: string): Promise<Upload> {
  const gone = new HttpError(404, "That upload isn't here any more. Start it again");
  if (!/^[0-9a-f-]{36}$/.test(id)) throw gone;
  const text = await fs.readFile(statePath(id), "utf8").catch(() => null);
  const u = text ? (JSON.parse(text) as Upload) : null;
  if (!u || u.userId !== userId) throw gone;
  return u;
}

const busy = new Set<string>();
/** One request at a time per upload: two writers would interleave, and two finishes would file it twice. */
async function exclusively<T>(id: string, run: () => Promise<T>): Promise<T> {
  if (busy.has(id)) throw new HttpError(409, "This upload is already being worked on");
  busy.add(id);
  try {
    return await run();
  } finally {
    busy.delete(id);
  }
}

const view = async (u: Upload) => ({ id: u.id, offset: u.result ? u.size : await received(u), size: u.size, chunkSize: CHUNK_SIZE });

export async function startUpload(userId: string, body: Record<string, unknown>, record: Pick<Upload, "recordId" | "sha1"> = {}) {
  const { kind, size } = body;
  if (!KINDS.includes(kind as UploadKind)) throw new HttpError(400, `kind must be one of ${KINDS.join(", ")}`);
  const fileName = typeof body.fileName === "string" ? path.basename(body.fileName.trim()).slice(0, 255) : "";
  if (!fileName) throw new HttpError(400, "fileName is required");
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) throw new HttpError(400, "size must be the file's size in bytes");
  if (size > config.uploadMaxMb * 1024 * 1024) {
    throw new HttpError(413, `File is larger than the ${config.uploadMaxMb >= 1024 ? `${Math.round(config.uploadMaxMb / 102.4) / 10} GB` : `${config.uploadMaxMb} MB`} upload limit`);
  }
  const fields: Record<string, string> = {};
  if (body.fields && typeof body.fields === "object") {
    for (const [k, v] of Object.entries(body.fields)) if (typeof v === "string" || typeof v === "number") fields[k] = String(v);
  }

  // Said now rather than after a gigabyte has gone up.
  const ext = path.extname(fileName).toLowerCase();
  const isMedia = PHOTO_EXTENSIONS.has(ext) || VIDEO_EXTENSIONS.has(ext);
  if (kind === "media" && !isMedia) throw new HttpError(400, `Unsupported file type '${ext || fileName}'`);
  if (kind !== "media" && isMedia) throw new HttpError(400, "Photos and videos go in through the media upload instead");
  if (kind === "drawing-set" && ext !== ".pdf") throw new HttpError(400, "A drawing set must be a PDF");
  if (fields.folder) folderFrom(fields.folder);

  const upload: Upload = { id: randomUUID(), userId, kind: kind as UploadKind, fileName, size, fields, ...record };
  const root = rootOf(upload.kind);
  const known = kind === "media" ? await prisma.mediaItem.count() : await prisma.fileDocument.count();
  if (known > 0 && !(await volumeOnline(root))) throw new HttpError(503, "The storage volume looks offline. Try again once the NAS is connected");
  await fs.mkdir(path.dirname(partPath(upload)), { recursive: true });
  const disk = await fs.statfs(root).catch(() => null);
  if (disk?.blocks && disk.bavail * disk.bsize < size) throw new HttpError(507, "There isn't enough free space on the storage volume for this file");

  await fs.mkdir(stateDir(), { recursive: true });
  await fs.writeFile(partPath(upload), "", { flag: "wx" });
  await saveState(upload);
  return view(upload);
}

export const uploadStatus = async (id: string, userId: string) => view(await load(id, userId));

/** Adds the next piece. `offset` has to be exactly what's here already; if not, the caller asks where to resume. */
export async function appendChunk(id: string, userId: string, offset: number, body: Readable) {
  return exclusively(id, async () => {
    const u = await load(id, userId);
    const have = u.result ? u.size : await received(u);
    if (offset !== have) throw new HttpError(409, `Expected the piece starting at ${have}`);
    const room = Math.min(u.size - have, CHUNK_SIZE * 2);
    let seen = 0;
    // Excess is read and dropped, not cut off: ending the stream early closes the connection before the answer gets out.
    const limit = new Transform({
      transform(chunk: Buffer, _enc, done) {
        seen += chunk.length;
        if (seen > room) done();
        else done(null, chunk);
      },
    });
    // If the connection drops partway, whatever landed is good and stays for resuming.
    await pipeline(body, limit, createWriteStream(partPath(u), { flags: "a" }));
    if (seen > room) {
      await fs.truncate(partPath(u), have);
      throw new HttpError(413, "More data than the file's stated size");
    }
    return view(u);
  });
}

function folderFrom(raw: string): string {
  try {
    return normalizeFolder(raw);
  } catch (err) {
    throw err instanceof OrganizeError ? new HttpError(400, err.message) : err;
  }
}

/** Moves a finished file to the first free name in its folder. */
async function placeFile(u: Upload) {
  const defaultFolder = u.kind === "file" ? `Uploads/${new Date().toISOString().slice(0, 10)}` : "Drawings";
  const ext = path.extname(u.fileName).toLowerCase();
  let base = "upload";
  try {
    base = sanitizeBaseName(path.basename(u.fileName, path.extname(u.fileName)));
  } catch {
    // a name with nothing usable in it
  }
  const target = await availableRelPath(folderFrom(u.fields.folder?.trim() || defaultFolder), base, ext);
  await fs.mkdir(path.dirname(target.absPath), { recursive: true });
  await fs.link(partPath(u), target.absPath).then(
    () => fs.rm(partPath(u), { force: true }), // link then remove: unlike rename, it can't replace a file that just took the name
    () => fs.rename(partPath(u), target.absPath), // network shares often don't do links
  );
  return target;
}

export async function finishUpload(req: FastifyRequest, id: string) {
  return exclusively(id, async () => {
    const u = await load(id, req.user!.id);
    if (u.result) return u.result;
    const have = await received(u);
    if (have !== u.size) throw new HttpError(409, `Only ${have} of ${u.size} bytes have arrived`);

    if (u.sha1 && (await sha1File(partPath(u))) !== u.sha1) {
      await fs.truncate(partPath(u), 0);
      throw new HttpError(409, "The file was damaged on the way. Send it again from the start");
    }

    let result: unknown;
    if (u.kind === "media") {
      const ext = path.extname(u.fileName).toLowerCase();
      const item = await saveMedia({ fields: u.fields, fileName: u.fileName, ext, kind: PHOTO_EXTENSIONS.has(ext) ? "PHOTO" : "VIDEO", tmpPath: partPath(u) }, { id: u.recordId, checksum: u.sha1 });
      await logAction(req, "media.upload", "MediaItem", item.id, { fileName: item.fileName, viaAssetId: item.assetId });
      result = { ...item, rawMetadata: undefined };
      await fs.rm(partPath(u), { force: true }); // still there when it turned out to be a repeat
    } else {
      const saved = await placeFile(u);
      const save = { file: saveFile, drawing: saveDrawing, "drawing-set": saveDrawingSet }[u.kind];
      result = await save(req, { fields: u.fields, saved, id: u.recordId });
    }
    await saveState({ ...u, result });
    return result;
  });
}

export async function cancelUpload(id: string, userId: string) {
  await exclusively(id, async () => {
    const u = await load(id, userId);
    if (!u.result) await fs.rm(partPath(u), { force: true });
    await fs.rm(statePath(id), { force: true });
  });
}
