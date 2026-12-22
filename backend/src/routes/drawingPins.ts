import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
import { drawingPageCount, drawingPageImage } from "../services/drawingPages.js";
import { HttpError } from "../utils/httpError.js";
import { sendDiskFile } from "../utils/sendFile.js";

const INCLUDE = { media: { select: { id: true, fileName: true, kind: true, thumbnailPath: true, deletedAt: true } } } as const;

/** A photo in the trash isn't shown; restoring it brings it back to the pin. */
function shown<T extends { media: { deletedAt: Date | null } | null }>(pin: T): T {
  return pin.media?.deletedAt ? { ...pin, media: null } : pin;
}

export async function parsePin(body: Record<string, unknown>) {
  const data: { x?: number; y?: number; page?: number; text?: string; resolved?: boolean; mediaId?: string | null } = {};
  for (const key of ["x", "y"] as const) {
    if (body[key] === undefined) continue;
    const n = body[key];
    if (typeof n !== "number" || !(n >= 0 && n <= 1)) throw new HttpError(400, `${key} must be between 0 and 1`);
    data[key] = n;
  }
  if (body.page !== undefined) {
    if (typeof body.page !== "number" || !Number.isInteger(body.page) || body.page < 1) throw new HttpError(400, "page must be a page number");
    data.page = body.page;
  }
  if (body.text !== undefined) {
    if (typeof body.text !== "string") throw new HttpError(400, "text must be text");
    data.text = body.text.trim().slice(0, 5000);
  }
  if (body.resolved !== undefined) {
    if (typeof body.resolved !== "boolean") throw new HttpError(400, "resolved must be true or false");
    data.resolved = body.resolved;
  }
  if (body.mediaId !== undefined) {
    const { mediaId } = body;
    const item = typeof mediaId === "string" && (await prisma.mediaItem.findFirst({ where: { id: mediaId, deletedAt: null }, select: { id: true } }));
    if (mediaId !== null && !item) throw new HttpError(400, "mediaId doesn't match a photo");
    data.mediaId = mediaId as string | null;
  }
  return data;
}

/** Notes and photos pinned to spots on a drawing. Kept beside the drawing; the PDF itself is never changed. */
export default async function drawingPinRoutes(app: FastifyInstance) {
  async function drawingWithFile(id: string) {
    const drawing = await prisma.drawing.findUnique({
      where: { id },
      select: { id: true, title: true, file: { select: { id: true, relPath: true, deletedAt: true } } },
    });
    if (!drawing) throw new HttpError(404, "not found");
    return { ...drawing, file: drawing.file?.deletedAt ? null : drawing.file };
  }

  app.get<{ Params: { id: string } }>("/api/drawings/:id/pins", async (req) => {
    const drawing = await drawingWithFile(req.params.id);
    const [pages, pins] = await Promise.all([
      drawing.file ? drawingPageCount(drawing.file) : 0,
      prisma.drawingPin.findMany({ where: { drawingId: drawing.id }, orderBy: { createdAt: "asc" }, include: INCLUDE }),
    ]);
    return { pages, pins: pins.map(shown) };
  });

  app.get<{ Params: { id: string; page: string } }>("/api/drawings/:id/pages/:page", async (req, reply) => {
    const { file } = await drawingWithFile(req.params.id);
    const page = Number(req.params.page);
    if (!file || !Number.isInteger(page) || page < 1 || page > (await drawingPageCount(file))) {
      return reply.code(404).send({ error: "That page isn't available" });
    }
    const image = await drawingPageImage(file, page);
    return sendDiskFile(req, reply, image, { contentType: "image/jpeg", cacheControl: "private, max-age=3600" });
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/drawings/:id/pins", async (req, reply) => {
    const drawing = await drawingWithFile(req.params.id);
    const { x, y, page = 1, text = "", mediaId } = await parsePin(req.body);
    if (x === undefined || y === undefined) throw new HttpError(400, "x and y are required");
    if (!text && !mediaId) throw new HttpError(400, "Add a note or a photo");
    if (!drawing.file || page > (await drawingPageCount(drawing.file))) throw new HttpError(400, "That page isn't in the drawing");
    const pin = await prisma.drawingPin.create({ data: { drawingId: drawing.id, page, x, y, text, mediaId, createdBy: req.user?.username }, include: INCLUDE });
    await logAction(req, "drawing-pin.create", "DrawingPin", pin.id, { title: drawing.title });
    return reply.code(201).send(pin);
  });

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/drawing-pins/:id", async (req) => {
    const existing = await prisma.drawingPin.findUnique({ where: { id: req.params.id }, include: { drawing: { select: { title: true } } } });
    if (!existing) throw new HttpError(404, "not found");
    const { page: _page, ...data } = await parsePin(req.body); // moved within its page, not to another
    const next = { ...existing, ...data };
    if (!next.text && !next.mediaId) throw new HttpError(400, "Add a note or a photo");
    const pin = await prisma.drawingPin.update({ where: { id: existing.id }, data, include: INCLUDE });
    await logAction(req, "drawing-pin.update", "DrawingPin", pin.id, { title: existing.drawing.title });
    return shown(pin);
  });

  app.delete<{ Params: { id: string } }>("/api/drawing-pins/:id", async (req, reply) => {
    const existing = await prisma.drawingPin.findUnique({ where: { id: req.params.id }, include: { drawing: { select: { title: true } } } });
    if (!existing) throw new HttpError(404, "not found");
    await prisma.drawingPin.delete({ where: { id: existing.id } });
    await logAction(req, "drawing-pin.delete", "DrawingPin", existing.id, { title: existing.drawing.title });
    return reply.code(204).send();
  });
}
