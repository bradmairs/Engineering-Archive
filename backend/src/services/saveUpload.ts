import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyRequest } from "fastify";
import { prisma } from "../db.js";
import { HttpError } from "../utils/httpError.js";
import { checkAssetId, parseCoordinate, parseDate } from "../utils/validate.js";
import { aiEnabled } from "./aiDocuments.js";
import { logAction } from "./audit.js";
import { InvalidDrawing, parseDrawing, titleFromFileName, toPrisma } from "./drawingInput.js";
import { DRAWING_INCLUDE } from "./drawingQuery.js";
import { pdfPageCount, queueSetProcessing } from "./drawingSets.js";
import { fileDocumentData } from "./fileIngest.js";
import { ingestMediaFile } from "./mediaIngest.js";
import { placeUpload, type ReceivedMedia, sanitizeSegment } from "./mediaUpload.js";

// What happens to an upload once it has arrived, however it got here: one
// multipart request, or in pieces (see chunkedUploads.ts).

/** A file already in its place on the files volume, with the form fields sent alongside. */
export interface SavedFile {
  fields: Record<string, string>;
  saved: { relPath: string; absPath: string };
  /** The id to give the new record, when the sender already has one for it. */
  id?: string;
}

/** Files a photo or video under "Mobile Uploads/<date>" and indexes it. */
export async function saveMedia({ fields, fileName, ext, kind, tmpPath }: ReceivedMedia, known: { id?: string; checksum?: string } = {}) {
  // The page's own id for this photo: a retry after a lost answer finds the first copy instead of adding another.
  const clientId = fields.clientId?.slice(0, 100) || undefined;
  const externalSource = clientId ? "web-upload" : undefined;
  if (clientId) {
    const already = await prisma.mediaItem.findUnique({
      where: { externalSource_externalId: { externalSource: "web-upload", externalId: clientId } },
      include: { asset: true },
    });
    if (already) return already;
  }

  const assetId = await checkAssetId(fields.assetId || undefined);
  const lat = parseCoordinate(fields.latitude, "latitude", 90);
  const lon = parseCoordinate(fields.longitude, "longitude", 180);
  const takenAt = parseDate(fields.takenAt, "takenAt");
  if (!lat.ok) throw new HttpError(400, lat.error);
  if (!lon.ok) throw new HttpError(400, lon.error);
  if (!takenAt.ok) throw new HttpError(400, takenAt.error);

  const today = new Date().toISOString().slice(0, 10);
  const relPath = `Mobile Uploads/${today}/${Date.now()}-${sanitizeSegment(fileName, `upload${ext}`)}`;
  const { absPath, stat } = await placeUpload(tmpPath, relPath);
  return ingestMediaFile({
    ...known,
    absPath,
    relPath,
    kind,
    fileSize: stat.size,
    modifiedAt: stat.mtime,
    overrideGpsLat: lat.value,
    overrideGpsLon: lon.value,
    fallbackCapturedAt: takenAt.value,
    explicitAssetId: assetId ?? undefined,
    markReviewed: !!assetId,
    externalSource,
    externalId: clientId,
  });
}

/** Removes the uploaded file if what was sent with it turns out to be wrong. */
async function orRemove<T>(saved: SavedFile["saved"], check: () => Promise<T>): Promise<T> {
  try {
    return await check();
  } catch (err) {
    await fs.rm(saved.absPath, { force: true });
    throw err instanceof InvalidDrawing ? new HttpError(400, err.message) : err;
  }
}

function jsonField(fields: Record<string, string>): Record<string, unknown> {
  try {
    const data = fields.data ? JSON.parse(fields.data) : {};
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {
    // answered below
  }
  throw new InvalidDrawing("data must be JSON");
}

const indexFile = async (saved: SavedFile["saved"]) => fileDocumentData(saved.absPath, saved.relPath, await fs.stat(saved.absPath));

/** Indexes a general file exactly as a scan would. */
export async function saveFile(req: FastifyRequest, { fields, saved, id }: SavedFile) {
  const assetId = await orRemove(saved, () => checkAssetId(fields.assetId || undefined));
  const data = await indexFile(saved);
  const doc = await prisma.fileDocument.create({
    data: {
      id,
      relPath: saved.relPath,
      ...data,
      assetId: assetId || data.assetId,
      category: fields.category?.trim() || data.category,
      description: fields.description?.trim() || null,
      // Choosing the asset up front is the review; otherwise it waits in File Review like a scanned file.
      needsReview: !assetId,
    },
  });
  await logAction(req, "file.upload", "FileDocument", doc.id, { relPath: doc.relPath, assetId: doc.assetId });
  return doc;
}

export const SET_DETAIL = {
  file: { select: { id: true, fileName: true, relPath: true, fileSize: true, deletedAt: true } },
  drawings: { include: DRAWING_INCLUDE, orderBy: { sheetNumber: "asc" as const } },
};

/** Registers a drawing-set PDF and starts splitting it in the background. */
export async function saveDrawingSet(req: FastifyRequest, { fields, saved }: SavedFile) {
  const links = await orRemove(saved, async () => {
    if (path.extname(saved.relPath).toLowerCase() !== ".pdf") throw new InvalidDrawing("A drawing set must be a PDF");
    const body = jsonField(fields);
    return parseDrawing({ assetTypeIds: body.assetTypeIds ?? [], assetIds: body.assetIds ?? [] }, { creating: false });
  });

  const file = await prisma.fileDocument.create({
    data: { relPath: saved.relPath, ...(await indexFile(saved)), category: "drawing set", needsReview: false },
  });
  const set = await prisma.drawingSet.create({
    data: { name: titleFromFileName(file.fileName), file: { connect: { id: file.id } } },
    include: SET_DETAIL,
  });
  await logAction(req, "drawing-set.upload", "DrawingSet", set.id, { relPath: file.relPath, ai: aiEnabled() });
  void queueSetProcessing(set.id, { assetTypeIds: links.assetTypeIds ?? [], assetIds: links.assetIds ?? [] });
  return set;
}

/** Creates a drawing from its file and details, or a drawing set (`kind: "set"`) when the PDF has several sheets. */
export async function saveDrawing(req: FastifyRequest, { fields, saved }: SavedFile) {
  const { body, data } = await orRemove(saved, async () => {
    const body = jsonField(fields);
    const title = titleFromFileName(path.basename(saved.relPath));
    return { body, data: await parseDrawing({ title, ...body, fileId: undefined }, { creating: true }) };
  });
  const fileData = await indexFile(saved);

  // A PDF with several sheets is a drawing set: split it into one drawing per sheet, the same as a set upload.
  if (path.extname(saved.relPath).toLowerCase() === ".pdf" && (await pdfPageCount(saved.absPath)) > 1) {
    const typedTitle = typeof body.title === "string" ? body.title.trim() : "";
    const setFile = await prisma.fileDocument.create({
      data: { relPath: saved.relPath, ...fileData, category: "drawing set", needsReview: false },
    });
    const set = await prisma.drawingSet.create({
      data: { name: typedTitle || titleFromFileName(setFile.fileName), file: { connect: { id: setFile.id } } },
    });
    await logAction(req, "drawing-set.upload", "DrawingSet", set.id, { relPath: setFile.relPath, via: "drawing upload" });
    void queueSetProcessing(set.id, { assetTypeIds: data.assetTypeIds ?? [], assetIds: data.assetIds ?? [] });
    return { ...set, kind: "set" as const };
  }

  const file = await prisma.fileDocument.create({
    data: {
      relPath: saved.relPath,
      ...fileData,
      category: "drawing",
      assetId: data.assetIds?.length === 1 ? data.assetIds[0] : fileData.assetId,
      description: data.title,
      needsReview: false,
    },
  });
  const drawing = await prisma.drawing.create({
    data: toPrisma({ ...data, fileId: file.id }, "create") as Parameters<typeof prisma.drawing.create>[0]["data"],
    include: DRAWING_INCLUDE,
  });
  await logAction(req, "drawing.upload", "Drawing", drawing.id, { title: drawing.title, relPath: file.relPath });
  return drawing;
}
