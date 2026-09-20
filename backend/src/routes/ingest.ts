import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { MultipartFile } from "@fastify/multipart";
import type { FastifyInstance } from "fastify";
import { config, PHOTO_EXTENSIONS, VIDEO_EXTENSIONS } from "../config.js";
import { prisma } from "../db.js";
import { requireApiKey } from "../services/apiKeyAuth.js";
import { ingestMediaFile } from "../services/mediaIngest.js";
import { parseCoordinate, parseDate } from "../utils/validate.js";

function sanitizeSegment(input: string): string {
  return input.replace(/[/\\:*?"<>|]/g, "_").trim().slice(0, 100) || "unknown";
}

/**
 * Inbound photo ingest for external systems that don't share the MEDIA_ROOT
 * volume directly — the APD project management app's site-visit photos, in
 * particular. The file is written under MEDIA_ROOT/APD Imports/<project>/...
 * so the usual folder-name asset matching applies unless an explicit
 * assetId is supplied.
 */
export default async function ingestRoutes(app: FastifyInstance) {
  app.post(
    "/api/external/site-visit-photos",
    { preHandler: requireApiKey("write") },
    async (req, reply) => {
      const fields: Record<string, string> = {};
      let filePart: MultipartFile | null = null;

      for await (const part of req.parts()) {
        if (part.type === "file") {
          if (filePart) {
            await part.toBuffer().catch(() => undefined); // drain extra file parts
            continue;
          }
          filePart = part;
        } else {
          fields[part.fieldname] = String(part.value);
        }
      }

      if (!filePart) {
        return reply.code(400).send({ error: "No file uploaded (expected a 'file' part)" });
      }

      const { projectName, siteVisitId, assetId, latitude, longitude, takenAt, externalId } = fields;
      const externalSource = fields.externalSource || "external";

      let explicitAssetId: string | undefined;
      if (assetId) {
        const asset = await prisma.asset.findUnique({ where: { id: assetId } });
        if (!asset || asset.deletedAt) {
          await filePart.toBuffer().catch(() => undefined);
          return reply.code(400).send({ error: `assetId '${assetId}' does not exist` });
        }
        explicitAssetId = assetId;
      } else if (!projectName) {
        await filePart.toBuffer().catch(() => undefined);
        return reply.code(400).send({ error: "Provide either assetId or projectName" });
      }

      const ext = path.extname(filePart.filename || "").toLowerCase() || ".jpg";
      const kind = PHOTO_EXTENSIONS.has(ext) ? "PHOTO" : VIDEO_EXTENSIONS.has(ext) ? "VIDEO" : null;
      if (!kind) {
        await filePart.toBuffer().catch(() => undefined);
        return reply.code(400).send({ error: `Unsupported file type '${ext}'` });
      }

      // Validate the caller-supplied metadata before writing anything: a bad
      // takenAt used to throw *after* the file was already saved, leaving an
      // orphaned upload behind and a 500 instead of a 400.
      const takenAtParsed = parseDate(takenAt, "takenAt");
      const latParsed = parseCoordinate(latitude, "latitude", 90);
      const lonParsed = parseCoordinate(longitude, "longitude", 180);
      const metaError = [takenAtParsed, latParsed, lonParsed].find((p) => !p.ok);
      if (metaError && !metaError.ok) {
        await filePart.toBuffer().catch(() => undefined);
        return reply.code(400).send({ error: metaError.error });
      }

      const folderSegments = ["APD Imports", sanitizeSegment(projectName || "Unassigned")];
      if (siteVisitId) folderSegments.push(sanitizeSegment(siteVisitId));
      const fileName = `${Date.now()}-${sanitizeSegment(filePart.filename || `photo${ext}`)}`;
      const relPath = [...folderSegments, fileName].join("/");
      const absPath = path.join(config.mediaRoot, relPath);

      await fs.mkdir(path.dirname(absPath), { recursive: true });
      await pipeline(filePart.file, createWriteStream(absPath));

      const stat = await fs.stat(absPath);

      const item = await ingestMediaFile({
        absPath,
        relPath,
        kind,
        fileSize: stat.size,
        modifiedAt: stat.mtime,
        overrideGpsLat: latParsed.ok ? latParsed.value : undefined,
        overrideGpsLon: lonParsed.ok ? lonParsed.value : undefined,
        overrideCapturedAt: takenAtParsed.ok ? takenAtParsed.value : undefined,
        explicitAssetId,
        markReviewed: explicitAssetId !== undefined,
        externalSource,
        externalId: externalId || undefined,
      });

      return reply.code(201).send(item);
    },
  );
}
