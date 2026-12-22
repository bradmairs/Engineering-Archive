import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";

/** A usable Obsidian note URL, or null. Only obsidian:// is allowed — these are rendered as clickable links. */
export function parseObsidianUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const url = raw.trim();
  if (url.length > 2000) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "obsidian:" ? url : null;
  } catch {
    return null;
  }
}

/** The note's name from an obsidian:// URL's file/path parameter, for a default label. */
export function noteNameFromUrl(url: string): string {
  const params = new URL(url).searchParams;
  const file = params.get("file") ?? params.get("path") ?? "";
  const name = file.split("/").pop()?.replace(/\.md$/i, "").trim();
  return name || "Obsidian note";
}

export default async function noteLinkRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { assetId?: string; drawingId?: string } }>("/api/note-links", async (req, reply) => {
    const { assetId, drawingId } = req.query;
    if (!assetId === !drawingId) return reply.code(400).send({ error: "pass exactly one of assetId or drawingId" });
    return prisma.noteLink.findMany({
      where: assetId ? { assetId } : { drawingId },
      orderBy: { createdAt: "asc" },
    });
  });

  app.post<{ Body: { assetId?: unknown; drawingId?: unknown; url?: unknown; label?: unknown } }>(
    "/api/note-links",
    async (req, reply) => {
      const { assetId, drawingId, label } = req.body ?? {};
      if (!assetId === !drawingId) return reply.code(400).send({ error: "pass exactly one of assetId or drawingId" });
      const url = parseObsidianUrl(req.body?.url);
      if (!url) return reply.code(400).send({ error: "url must be an obsidian:// link" });

      if (typeof assetId === "string") {
        if (!(await prisma.asset.findFirst({ where: { id: assetId, deletedAt: null } }))) {
          return reply.code(400).send({ error: "assetId doesn't match an asset" });
        }
      } else if (typeof drawingId === "string") {
        if (!(await prisma.drawing.findUnique({ where: { id: drawingId } }))) {
          return reply.code(400).send({ error: "drawingId doesn't match a drawing" });
        }
      } else {
        return reply.code(400).send({ error: "assetId/drawingId must be an id" });
      }

      const already = await prisma.noteLink.findFirst({
        where: { url, assetId: typeof assetId === "string" ? assetId : null, drawingId: typeof drawingId === "string" ? drawingId : null },
      });
      if (already) return reply.code(200).send(already);

      const link = await prisma.noteLink.create({
        data: {
          url,
          label: (typeof label === "string" && label.trim().slice(0, 200)) || noteNameFromUrl(url),
          assetId: typeof assetId === "string" ? assetId : null,
          drawingId: typeof drawingId === "string" ? drawingId : null,
        },
      });
      await logAction(req, "note-link.create", "NoteLink", link.id, { label: link.label, assetId: link.assetId, drawingId: link.drawingId });
      return reply.code(201).send(link);
    },
  );

  app.delete<{ Params: { id: string } }>("/api/note-links/:id", async (req, reply) => {
    const link = await prisma.noteLink.findUnique({ where: { id: req.params.id } });
    if (!link) return reply.code(404).send({ error: "not found" });
    await prisma.noteLink.delete({ where: { id: link.id } });
    await logAction(req, "note-link.delete", "NoteLink", link.id, { label: link.label });
    return reply.code(204).send();
  });
}
