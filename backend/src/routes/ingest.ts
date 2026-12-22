import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { requireApiKey } from "../services/apiKeyAuth.js";
import { sha1File } from "../services/checksum.js";
import { ingestMediaFile } from "../services/mediaIngest.js";
import { placeUpload, receiveMediaUpload, sanitizeSegment } from "../services/mediaUpload.js";
import { HttpError } from "../utils/httpError.js";
import { checkAssetId, parseCoordinate, parseDate } from "../utils/validate.js";
import { isGone } from "../utils/volume.js";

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
      const item = await receiveMediaUpload(req, async ({ fields, fileName, ext, kind, tmpPath }) => {
        const { projectName, siteVisitId, latitude, longitude, takenAt } = fields;
        const externalSource = fields.externalSource || "external";
        const externalId = fields.externalId || undefined;

        const assetId = (await checkAssetId(fields.assetId || undefined)) ?? undefined;
        if (!assetId && !projectName) throw new HttpError(400, "Provide either assetId or projectName");
        const capturedAt = parseDate(takenAt, "takenAt");
        const lat = parseCoordinate(latitude, "latitude", 90);
        const lon = parseCoordinate(longitude, "longitude", 180);
        for (const p of [capturedAt, lat, lon]) if (!p.ok) throw new HttpError(400, p.error);

        // A resend of something already here: the same picture is left exactly
        // as it is (renames and all); a changed one replaces the old file.
        const previous = externalId
          ? await prisma.mediaItem.findUnique({ where: { externalSource_externalId: { externalSource, externalId } }, include: { asset: true } })
          : null;
        const checksum = await sha1File(tmpPath);
        if (previous?.checksum === checksum && !(await isGone(path.join(config.mediaRoot, previous.relPath)))) return previous;

        const folders = ["APD Imports", sanitizeSegment(projectName || "Unassigned", "unknown")];
        if (siteVisitId) folders.push(sanitizeSegment(siteVisitId, "unknown"));
        const relPath = [...folders, `${Date.now()}-${sanitizeSegment(fileName, `photo${ext}`)}`].join("/");
        const { absPath, stat } = await placeUpload(tmpPath, relPath);

        const saved = await ingestMediaFile({
          absPath,
          relPath,
          kind,
          fileSize: stat.size,
          modifiedAt: stat.mtime,
          checksum,
          overrideGpsLat: lat.ok ? lat.value : undefined,
          overrideGpsLon: lon.ok ? lon.value : undefined,
          overrideCapturedAt: capturedAt.ok ? capturedAt.value : undefined,
          explicitAssetId: assetId,
          markReviewed: assetId !== undefined,
          externalSource,
          externalId,
        });
        // Otherwise the replaced file would come back as a separate photo on the next scan.
        if (previous && previous.relPath !== relPath) await fs.rm(path.join(config.mediaRoot, previous.relPath), { force: true });
        return saved;
      });

      return reply.code(201).send(item);
    },
  );
}
