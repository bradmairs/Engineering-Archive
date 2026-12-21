import { prisma } from "../db.js";
import { hideTrashedFile } from "./liveFile.js";

export const DRAWING_INCLUDE = {
  assetTypes: { select: { id: true, label: true, color: true }, orderBy: { label: "asc" } },
  assets: { where: { deletedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" } },
  file: { select: { id: true, fileName: true, relPath: true, fileSize: true, deletedAt: true } },
  set: { select: { id: true, name: true, sheetCount: true } },
} as const;

export interface DrawingFilters {
  q?: string;
  assetTypeId?: string;
  assetId?: string;
  discipline?: string;
  status?: string;
}

/** Drawings matching every given filter; `q` searches number, title, revision, description, address and file name. */
export async function findDrawings({ q, assetTypeId, assetId, discipline, status }: DrawingFilters) {
  const term = q?.trim();
  const drawings = await prisma.drawing.findMany({
    where: {
      ...(assetTypeId ? { assetTypes: { some: { id: assetTypeId } } } : {}),
      ...(assetId ? { assets: { some: { id: assetId } } } : {}),
      ...(discipline ? { discipline } : {}),
      ...(status ? { status } : {}),
      ...(term
        ? {
            OR: [
              { title: { contains: term } },
              { drawingNumber: { contains: term } },
              { revision: { contains: term } },
              { description: { contains: term } },
              { address: { contains: term } },
              { file: { fileName: { contains: term } } },
            ],
          }
        : {}),
    },
    include: DRAWING_INCLUDE,
    orderBy: [{ drawingNumber: "asc" }, { revision: "asc" }, { title: "asc" }],
  });
  return drawings.map(hideTrashedFile);
}
