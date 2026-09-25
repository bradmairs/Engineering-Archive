import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { prisma } from "../db.js";

export class OrganizeError extends Error {}

// Characters SMB/Windows shares reject in names, plus control characters.
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[<>:"|?*\x00-\x1f]/g;
const HAS_UNSAFE_CHAR = /[<>:"|?*\x00-\x1f]/;

/** Cleans a user-typed base name (no extension) into something safe to write. */
export function sanitizeBaseName(raw: string): string {
  const cleaned = raw
    .replace(/[/\\]/g, "_")
    .replace(/\.\./g, "_")
    .replace(UNSAFE_CHARS, "_")
    .trim()
    .replace(/[. ]+$/, "")
    .slice(0, 150)
    .trim();
  if (!cleaned) throw new OrganizeError("name cannot be empty");
  return cleaned;
}

/**
 * Validates a folder path relative to the files volume ("" = the root).
 * Rejects anything that could escape it (absolute paths, "..") rather than
 * silently rewriting it, since a folder is a deliberate choice.
 */
export function normalizeFolder(raw: string): string {
  const parts = raw
    .replace(/\\/g, "/")
    .split("/")
    .map((p) => p.trim())
    .filter((p) => p !== "" && p !== ".");
  if (parts.length > 10) throw new OrganizeError("folder is nested too deeply");
  for (const part of parts) {
    if (part === "..") throw new OrganizeError('folder cannot contain ".."');
    if (HAS_UNSAFE_CHAR.test(part)) {
      throw new OrganizeError(`folder name "${part}" contains characters that aren't allowed (< > : " | ? *)`);
    }
    if (part.length > 150) throw new OrganizeError("folder name is too long");
    if (part.endsWith(".")) throw new OrganizeError(`folder name "${part}" can't end with a dot`);
  }
  return parts.join("/");
}

async function existsOnDisk(abs: string): Promise<boolean> {
  return fs.access(abs).then(() => true, () => false);
}

/**
 * Renames and/or moves a file on the files volume and updates its row to
 * match. Never overwrites: a clash gets a "-2", "-3"… suffix. If the row
 * update fails after the move, the move is undone so disk and DB agree.
 */
export async function moveFile(
  item: { id: string; relPath: string; fileName: string },
  opts: { baseName?: string; folder?: string },
): Promise<{ relPath: string; fileName: string; changed: boolean }> {
  const currentDir = path.posix.dirname(item.relPath) === "." ? "" : path.posix.dirname(item.relPath);
  const ext = path.posix.extname(item.fileName);

  const folder = opts.folder === undefined ? currentDir : normalizeFolder(opts.folder);
  const baseName =
    opts.baseName === undefined ? item.fileName.slice(0, item.fileName.length - ext.length) : sanitizeBaseName(opts.baseName);

  const join = (name: string) => (folder ? `${folder}/${name}` : name);
  let fileName = `${baseName}${ext}`;
  let relPath = join(fileName);
  if (relPath === item.relPath) return { relPath, fileName, changed: false };

  const root = path.resolve(config.filesRoot);
  const inRoot = (rel: string) => {
    const abs = path.resolve(root, rel);
    return abs === root || abs.startsWith(root + path.sep) ? abs : null;
  };

  for (let n = 2; ; n++) {
    const abs = inRoot(relPath);
    if (!abs) throw new OrganizeError("that location is outside the files folder");
    const taken =
      (await existsOnDisk(abs)) || (await prisma.fileDocument.findUnique({ where: { relPath }, select: { id: true } }));
    if (!taken) break;
    // Same name in the same place as this very file is handled above; any
    // other clash gets a numbered suffix.
    fileName = `${baseName}-${n}${ext}`;
    relPath = join(fileName);
  }

  const from = inRoot(item.relPath);
  const to = inRoot(relPath);
  if (!from || !to) throw new OrganizeError("that location is outside the files folder");

  await fs.mkdir(path.dirname(to), { recursive: true });
  await fs.rename(from, to);
  return { relPath, fileName, changed: true };
}

/** Undo for moveFile when the follow-up DB write fails. */
export async function undoMove(oldRelPath: string, newRelPath: string): Promise<void> {
  await fs.rename(path.join(config.filesRoot, newRelPath), path.join(config.filesRoot, oldRelPath)).catch(() => undefined);
}

export interface OrganizeInput {
  baseName?: string;
  folder?: string;
  category?: string;
  assetId?: string | null;
  description?: string | null;
  needsReview?: boolean;
}

type FileRow = NonNullable<Awaited<ReturnType<typeof prisma.fileDocument.findUnique>>>;

/**
 * Validates and applies a rename/move/type/asset/description change to one
 * file (and marks it reviewed unless told otherwise). Shared by the single
 * and bulk File Review endpoints. Throws OrganizeError for bad input.
 */
export async function applyOrganize(item: FileRow, input: OrganizeInput) {
  let category: string | undefined;
  if (input.category !== undefined) {
    category = input.category.trim().toLowerCase().slice(0, 40);
    if (!category) throw new OrganizeError("type cannot be empty");
  }
  if (input.assetId) {
    const asset = await prisma.asset.findFirst({ where: { id: input.assetId, deletedAt: null }, select: { id: true } });
    if (!asset) throw new OrganizeError("asset not found");
  }

  const moved = await moveFile(item, { baseName: input.baseName, folder: input.folder });

  let updated;
  try {
    updated = await prisma.fileDocument.update({
      where: { id: item.id },
      data: {
        ...(moved.changed ? { relPath: moved.relPath, fileName: moved.fileName } : {}),
        category,
        assetId: input.assetId,
        description: input.description === undefined ? undefined : input.description?.trim() || null,
        needsReview: input.needsReview ?? false,
      },
      include: { asset: true },
    });
  } catch (err) {
    if (moved.changed) await undoMove(item.relPath, moved.relPath);
    throw err;
  }
  return { updated, moved, category };
}
