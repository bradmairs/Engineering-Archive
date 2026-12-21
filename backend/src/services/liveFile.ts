import { prisma } from "../db.js";

/** A file by id, unless it's in the trash. */
export function liveFile(id: string) {
  return prisma.fileDocument.findFirst({ where: { id, deletedAt: null } });
}

/** A drawing (or anything with a file) as shown: a file in the trash counts as no file. The link itself is kept, so restoring brings it back. */
export function hideTrashedFile<T extends { file: { deletedAt: Date | null } | null }>(row: T): T {
  return row.file?.deletedAt ? { ...row, file: null } : row;
}

/** The same for a drawing set and every sheet in it. */
export function hideTrashedSetFiles<D extends { file: { deletedAt: Date | null } | null }, T extends { file: { deletedAt: Date | null } | null; drawings: D[] }>(
  set: T | null,
): T | null {
  return set && { ...hideTrashedFile(set), drawings: set.drawings.map(hideTrashedFile) };
}
