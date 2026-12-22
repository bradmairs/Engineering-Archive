import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { HttpError } from "../utils/httpError.js";
import { isGone } from "../utils/volume.js";

/**
 * Renames a media item's original file on the NAS to `desiredFileName`,
 * updating relPath/fileName to match. Never overwrites an existing file —
 * appends "-2", "-3", etc. on a collision.
 */
export async function renameMediaFile(item: { id: string; relPath: string }, desiredFileName: string) {
  const dir = path.dirname(item.relPath);
  const join = (name: string) => (dir === "." ? name : `${dir}/${name}`);

  if (await isGone(path.join(config.mediaRoot, item.relPath))) {
    throw new HttpError(404, "The file isn't on the storage volume right now, so it can't be renamed");
  }
  let fileName = desiredFileName;
  let relPath = join(fileName);
  const ext = path.extname(fileName);
  const base = fileName.slice(0, fileName.length - ext.length);
  for (let n = 2; await fs.access(path.join(config.mediaRoot, relPath)).then(() => true, () => false); n++) {
    fileName = `${base}-${n}${ext}`;
    relPath = join(fileName);
  }

  await fs.rename(path.join(config.mediaRoot, item.relPath), path.join(config.mediaRoot, relPath));

  try {
    return await prisma.mediaItem.update({ where: { id: item.id }, data: { relPath, fileName } });
  } catch (err) {
    // Put it back, so the file and its record agree.
    await fs.rename(path.join(config.mediaRoot, relPath), path.join(config.mediaRoot, item.relPath)).catch(() => undefined);
    throw err;
  }
}

/** Replaces an item's tags with these. */
export async function setMediaTags(mediaItemId: string, tagNames: string[]) {
  const tags: { id: string }[] = [];
  for (const name of tagNames) tags.push(await prisma.tag.upsert({ where: { name }, create: { name }, update: {} }));
  await prisma.$transaction([
    prisma.mediaTag.deleteMany({ where: { mediaItemId } }),
    prisma.mediaTag.createMany({ data: tags.map((tag) => ({ mediaItemId, tagId: tag.id })) }),
  ]);
}
