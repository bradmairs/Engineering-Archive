import { prisma } from "../db.js";
import { snippet } from "./documentText.js";
import { MEDIA_LIST_SELECT } from "./mediaList.js";

const RESULT_LIMIT = 15;

/**
 * Every word must be somewhere in the item: its name, place, asset, tags, description or metadata. So "valve
 * hillcrest" finds a photo tagged Valve and filed on Hillcrest pump station.
 */
export const mediaWords = (q: string) =>
  q
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 10)
    .map((word) => ({
      OR: [
        { fileName: { contains: word } },
        { relPath: { contains: word } },
        { cameraMake: { contains: word } },
        { cameraModel: { contains: word } },
        { lensModel: { contains: word } },
        { locationName: { contains: word } },
        { address: { contains: word } },
        { asset: { name: { contains: word } } },
        { tags: { some: { tag: { name: { contains: word } } } } },
        // Falls back to a substring match over the full raw EXIF/IPTC/XMP
        // blob so camera settings and other fields not broken out into
        // their own columns (aperture, ISO, GPS processing method, etc.)
        // are still searchable.
        { rawMetadata: { contains: word } },
        // AI-generated scene/equipment description (see aiAnalysis.ts).
        { aiDescription: { contains: word } },
      ],
    }));

/**
 * The cross-entity search behind both the login-protected /api/search (the web
 * UI) and the API-key /api/external/search (other services) — one query, so
 * the two can't drift apart.
 */
export async function runSearch(q: string, range: { from?: Date; to?: Date } = {}) {
  const dated = range.from || range.to ? { gte: range.from, lte: range.to } : undefined;
  const [assets, media, files, drawings] = await Promise.all([
    prisma.asset.findMany({
      where: {
        deletedAt: null,
        OR: [{ name: { contains: q } }, { description: { contains: q } }, { address: { contains: q } }],
      },
      include: { assetType: true },
      take: RESULT_LIMIT,
      orderBy: { name: "asc" },
    }),
    prisma.mediaItem.findMany({
      where: {
        deletedAt: null,
        ...(dated ? { capturedAt: dated } : {}),
        AND: mediaWords(q),
      },
      select: MEDIA_LIST_SELECT,
      take: RESULT_LIMIT,
      orderBy: { capturedAt: "desc" },
    }),
    prisma.fileDocument.findMany({
      where: {
        deletedAt: null,
        ...(dated ? { modifiedAt: dated } : {}),
        OR: [
          { fileName: { contains: q } },
          { relPath: { contains: q } },
          { category: { contains: q } },
          { description: { contains: q } },
          { asset: { name: { contains: q } } },
          // The document's own text (or OCR for scans), so a search finds
          // what's inside a drawing or PDF, not just its filename.
          { ocrText: { contains: q } },
        ],
      },
      include: { asset: true },
      take: RESULT_LIMIT,
      orderBy: { modifiedAt: "desc" },
    }),
    prisma.drawing.findMany({
      where: {
        ...(dated ? { drawingDate: dated } : {}),
        OR: [
          { title: { contains: q } },
          { drawingNumber: { contains: q } },
          { description: { contains: q } },
          { discipline: { contains: q } },
          { address: { contains: q } },
          { assets: { some: { name: { contains: q } } } },
          { assetTypes: { some: { label: { contains: q } } } },
          { file: { deletedAt: null, ocrText: { contains: q } } },
          { pins: { some: { text: { contains: q } } } },
        ],
      },
      include: {
        assetTypes: { select: { id: true, label: true, color: true } },
        assets: { where: { deletedAt: null }, select: { id: true, name: true } },
        file: { select: { ocrText: true, deletedAt: true } },
        pins: { where: { text: { contains: q } }, select: { text: true }, take: 1 },
      },
      take: RESULT_LIMIT,
      orderBy: [{ drawingNumber: "asc" }, { title: "asc" }],
    }),
  ]);

  return {
    query: q,
    assets,
    media,
    files: files.map((f) => ({ ...f, ocrText: f.ocrText?.slice(0, 200) ?? null, textMatch: snippet(f.ocrText, q) })),
    drawings: drawings.map(({ file, pins, ...d }) => ({
      ...d,
      textMatch: snippet(pins[0]?.text, q) ?? (file?.deletedAt ? null : snippet(file?.ocrText, q)),
    })),
  };
}
