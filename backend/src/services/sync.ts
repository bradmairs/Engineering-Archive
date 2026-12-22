import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyRequest } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { parsePin } from "../routes/drawingPins.js";
import { parseInspection } from "../routes/inspections.js";
import { noteNameFromUrl, parseObsidianUrl } from "../routes/noteLinks.js";
import { HttpError } from "../utils/httpError.js";
import { checkAssetId, checkTagNames, parseCoordinate, parseDate } from "../utils/validate.js";
import { assetTypeKey, HEX_COLOR, parseAssetPatch } from "./assetInput.js";
import { logAction } from "./audit.js";
import { type DrawingData, InvalidDrawing, parseDrawing, toPrisma } from "./drawingInput.js";
import { applyOrganize, OrganizeError, sanitizeBaseName } from "./fileOrganize.js";
import { reverseGeocode } from "./geocode.js";
import { syncLastInspected } from "./inspections.js";
import { renameMediaFile, setMediaTags } from "./mediaEdit.js";
import { linkRevision } from "./revisions.js";

/**
 * Two-way sync with My As-Built. The device takes a snapshot, compares it with
 * what it last agreed with this archive, and sends its own changes back, each
 * naming the revision it was based on. A record changed here since then is a
 * conflict, answered with how it is now, so nobody's edit is overwritten unseen.
 *
 * A record is `data` (what either side may change, fingerprinted as `rev`) and
 * `info` (what only this archive knows). See docs/sync.md.
 */

/** In the order they depend on each other: what's created first can be linked to by what follows. */
export const SYNC_KINDS = ["assetTypes", "assets", "files", "drawingSets", "drawings", "media", "inspections", "pins", "noteLinks"] as const;
export type SyncKind = (typeof SYNC_KINDS)[number];
type Fields = Record<string, unknown>;

export interface SyncRecord {
  id: string;
  rev: string;
  data: Fields;
  info: Fields;
}

export const MAX_CHANGES = 200;
/** A device that has lost its own archive must not be able to empty this one. */
export const MAX_DELETES = 25;

const sha1 = (text: string) => createHash("sha1").update(text).digest("hex");
const record = (id: string, data: Fields, info: Fields = {}): SyncRecord => ({ id, rev: sha1(JSON.stringify(data)).slice(0, 16), data, info });
const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();
const folderOf = (relPath: string) => (relPath.includes("/") ? relPath.slice(0, relPath.lastIndexOf("/")) : "");
const LIVE = { deletedAt: null } as const;
const LIVE_IDS = { where: LIVE, select: { id: true } } as const;

/** Reads every live record of a kind, or the one with `id`. Links to things in the trash read as no link. */
const loaders: Record<SyncKind, (id?: string) => Promise<SyncRecord[]>> = {
  async assetTypes(id) {
    const rows = await prisma.assetType.findMany({ where: { id } });
    return rows.map((r) => record(r.id, { label: r.label, icon: r.icon, color: r.color }, { key: r.key, createdAt: r.createdAt }));
  },

  async assets(id) {
    const rows = await prisma.asset.findMany({ where: { id, ...LIVE }, include: { parent: { select: { deletedAt: true } } } });
    return rows.map((r) =>
      record(
        r.id,
        {
          name: r.name,
          assetTypeId: r.assetTypeId,
          description: r.description,
          lat: r.lat,
          lon: r.lon,
          address: r.address,
          parentId: r.parent?.deletedAt ? null : r.parentId,
          inspectionIntervalDays: r.inspectionIntervalDays,
          serviceAreaGeoJson: r.serviceAreaGeoJson,
        },
        { lastInspectedAt: r.lastInspectedAt, createdAt: r.createdAt, updatedAt: r.updatedAt },
      ),
    );
  },

  async files(id) {
    const [rows, withText] = await Promise.all([
      prisma.fileDocument.findMany({
        where: { id, ...LIVE },
        select: {
          id: true, relPath: true, fileName: true, fileSize: true, checksum: true, category: true, description: true, importedAt: true, modifiedAt: true,
          assetId: true, needsReview: true, revisionLabel: true, revisionOfId: true, asset: { select: { deletedAt: true } }, revisionOf: { select: { deletedAt: true } },
        },
      }),
      // Asked separately so the text itself (up to 200,000 characters each) isn't read just to see whether it's there.
      prisma.fileDocument.findMany({ where: { id, ...LIVE, ocrText: { not: null }, NOT: { ocrText: "" } }, select: { id: true } }),
    ]);
    const hasText = new Set(withText.map((r) => r.id));
    return rows.map((r) =>
      record(
        r.id,
        {
          fileName: r.fileName,
          folder: folderOf(r.relPath),
          category: r.category,
          description: r.description,
          assetId: r.asset?.deletedAt ? null : r.assetId,
          needsReview: r.needsReview,
          revisionLabel: r.revisionLabel,
          revisionOfId: r.revisionOf?.deletedAt ? null : r.revisionOfId,
        },
        { size: r.fileSize, sha1: r.checksum, hasText: hasText.has(r.id), importedAt: r.importedAt, modifiedAt: r.modifiedAt },
      ),
    );
  },

  async drawingSets(id) {
    const rows = await prisma.drawingSet.findMany({ where: { id }, include: { file: { select: { deletedAt: true } } } });
    return rows.map((r) =>
      record(
        r.id,
        { name: r.name, description: r.description, fileId: r.file?.deletedAt ? null : r.fileId },
        { status: r.status, sheetCount: r.sheetCount, progress: r.progress, error: r.error, createdAt: r.createdAt, updatedAt: r.updatedAt },
      ),
    );
  },

  async drawings(id) {
    const rows = await prisma.drawing.findMany({
      where: { id },
      include: { assetTypes: { select: { id: true } }, assets: LIVE_IDS, file: { select: { deletedAt: true } } },
    });
    return rows.map((r) =>
      record(
        r.id,
        {
          title: r.title,
          drawingNumber: r.drawingNumber,
          revision: r.revision,
          discipline: r.discipline,
          status: r.status,
          drawingDate: r.drawingDate,
          description: r.description,
          address: r.address,
          lat: r.lat,
          lon: r.lon,
          fileId: r.file?.deletedAt ? null : r.fileId,
          setId: r.setId,
          sheetNumber: r.sheetNumber,
          assetTypeIds: ids(r.assetTypes),
          assetIds: ids(r.assets),
        },
        { createdAt: r.createdAt, updatedAt: r.updatedAt },
      ),
    );
  },

  async media(id) {
    const rows = await prisma.mediaItem.findMany({
      where: { id, ...LIVE },
      select: {
        id: true, relPath: true, fileName: true, kind: true, fileSize: true, checksum: true, capturedAt: true, importedAt: true, modifiedAt: true,
        width: true, height: true, durationSec: true, cameraMake: true, cameraModel: true, lensModel: true, gpsLat: true, gpsLon: true, gpsAltitude: true,
        locationName: true, address: true, thumbnailPath: true, assetId: true, needsReview: true, aiDescription: true,
        asset: { select: { deletedAt: true } }, tags: { select: { tag: { select: { name: true } } } },
      },
    });
    return rows.map((r) =>
      record(
        r.id,
        {
          fileName: r.fileName,
          assetId: r.asset?.deletedAt ? null : r.assetId,
          needsReview: r.needsReview,
          tags: r.tags.map((t) => t.tag.name).sort(),
          gpsLat: r.gpsLat,
          gpsLon: r.gpsLon,
          capturedAt: r.capturedAt,
          caption: r.aiDescription,
        },
        {
          kind: r.kind, folder: folderOf(r.relPath), size: r.fileSize, sha1: r.checksum, width: r.width, height: r.height, durationSec: r.durationSec,
          cameraMake: r.cameraMake, cameraModel: r.cameraModel, lensModel: r.lensModel, gpsAltitude: r.gpsAltitude, locationName: r.locationName,
          address: r.address, thumbnail: r.thumbnailPath, importedAt: r.importedAt, modifiedAt: r.modifiedAt,
        },
      ),
    );
  },

  async inspections(id) {
    const rows = await prisma.inspection.findMany({ where: { id, asset: LIVE }, include: { media: LIVE_IDS } });
    return rows.map((r) =>
      record(
        r.id,
        { assetId: r.assetId, inspectedAt: r.inspectedAt, condition: r.condition, notes: r.notes, mediaIds: ids(r.media) },
        { createdBy: r.createdBy, createdAt: r.createdAt },
      ),
    );
  },

  async pins(id) {
    const rows = await prisma.drawingPin.findMany({ where: { id }, include: { media: { select: { deletedAt: true } } } });
    return rows.map((r) =>
      record(
        r.id,
        { drawingId: r.drawingId, page: r.page, x: r.x, y: r.y, text: r.text, mediaId: r.media?.deletedAt ? null : r.mediaId, resolved: r.resolved },
        { createdBy: r.createdBy, createdAt: r.createdAt },
      ),
    );
  },

  async noteLinks(id) {
    const rows = await prisma.noteLink.findMany({ where: { id, OR: [{ assetId: null }, { asset: LIVE }] } });
    return rows.map((r) => record(r.id, { url: r.url, label: r.label, assetId: r.assetId, drawingId: r.drawingId }, { createdAt: r.createdAt }));
  },
};

export const loadRecord = async (kind: SyncKind, id: string): Promise<SyncRecord | null> => (await loaders[kind](id))[0] ?? null;

/** Identifies this archive, so a device pointed at a different one starts afresh instead of reading "all of it was deleted". */
async function archiveId(): Promise<string> {
  const file = path.join(config.dataDir, "archive-id");
  const read = () => fs.readFile(file, "utf8").then((s) => s.trim(), () => "");
  const existing = await read();
  if (existing) return existing;
  await fs.mkdir(config.dataDir, { recursive: true });
  // "wx" so two first requests at once agree on one id.
  await fs.writeFile(file, randomUUID(), { flag: "wx" }).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "EEXIST") throw err;
  });
  return read();
}

export async function snapshot() {
  const records = {} as Record<SyncKind, SyncRecord[]>;
  for (const kind of SYNC_KINDS) records[kind] = await loaders[kind]();
  return { archiveId: await archiveId(), records };
}

export interface SyncResult {
  kind: unknown;
  id: unknown;
  /**
   * ok: done, `record` is how it is now (none after a delete).
   * conflict: changed here since `base`, or already here; nothing done, `record` is how it is now.
   * exists: the same thing is already here under another id; use that `record` instead.
   * gone: deleted here since `base`. Sending it again without a base puts it back.
   */
  status: "ok" | "conflict" | "exists" | "gone" | "error";
  record?: SyncRecord;
  error?: string;
}

const ID = /^[A-Za-z0-9_-]{8,64}$/;
export function checkSyncId(id: unknown): string {
  if (typeof id !== "string" || !ID.test(id)) throw new HttpError(400, "id must be 8 to 64 letters, digits, - or _");
  return id;
}

/** The given text field, trimmed; undefined when it wasn't sent. */
function text(fields: Fields, key: string, max = 10_000): string | null | undefined {
  const v = fields[key];
  if (v === undefined || v === null) return v;
  if (typeof v !== "string") throw new HttpError(400, `${key} must be text`);
  return v.trim().slice(0, max) || null;
}
function flag(fields: Fields, key: string): boolean | undefined {
  const v = fields[key];
  if (v !== undefined && typeof v !== "boolean") throw new HttpError(400, `${key} must be true or false`);
  return v;
}
/** A date field where null clears it. */
function date(fields: Fields, key: string): Date | null | undefined {
  if (fields[key] === null) return null;
  const d = parseDate(fields[key], key);
  if (!d.ok) throw new HttpError(400, d.error);
  return d.value;
}
function coordinate(fields: Fields, key: string, limit: number): number | null | undefined {
  if (fields[key] === null) return null;
  const n = parseCoordinate(fields[key], key, limit);
  if (!n.ok) throw new HttpError(400, n.error);
  return n.value;
}

const baseName = (fileName: string) => path.basename(fileName, path.extname(fileName));
/** The new base name if a rename was asked for. The extension always stays. */
function renameTo(fields: Fields, current: string): string | undefined {
  const wanted = text(fields, "fileName", 255);
  if (wanted === undefined || wanted === current) return undefined;
  const clean = sanitizeBaseName(baseName(wanted ?? ""));
  return clean === baseName(current) ? undefined : clean;
}

/** Thrown by a create that turns out to be something already here under another id. */
class Exists extends Error {
  constructor(public existingId: string) {
    super("exists");
  }
}

/** Creates (`current` null) or changes a record. Only the fields sent are touched. */
const savers: Record<SyncKind, (req: FastifyRequest, id: string, fields: Fields, current: SyncRecord | null) => Promise<unknown>> = {
  async assetTypes(_req, id, fields, current) {
    const label = text(fields, "label", 200);
    if (label === null || (!current && !label)) throw new HttpError(400, "label can't be empty");
    const color = text(fields, "color", 7);
    if (color && !HEX_COLOR.test(color)) throw new HttpError(400, "color must be a hex color like #1d4ed8");
    const data = { label, color, icon: text(fields, "icon", 100) };
    if (current) return prisma.assetType.update({ where: { id }, data });
    const key = assetTypeKey(text(fields, "key", 200) || label!);
    const same = await prisma.assetType.findUnique({ where: { key }, select: { id: true } });
    if (same) throw new Exists(same.id);
    return prisma.assetType.create({ data: { ...data, id, key, label: label! } });
  },

  async assets(_req, id, fields, current) {
    const data = await parseAssetPatch(id, current ? fields : { ...fields, name: fields.name ?? "" }).catch((err: Error) => {
      throw new HttpError(400, err.message);
    });
    if (current) return prisma.asset.update({ where: { id }, data });
    // Clearing deletedAt is what brings one back from the trash.
    return prisma.asset.upsert({ where: { id }, create: { ...data, id, name: data.name! }, update: { ...data, deletedAt: null } });
  },

  async files(_req, id, fields, current) {
    if (!current) {
      const { count } = await prisma.fileDocument.updateMany({ where: { id }, data: { deletedAt: null } });
      if (!count) throw new HttpError(400, "Upload the file first");
    }
    const item = await prisma.fileDocument.findUniqueOrThrow({ where: { id } });
    const folder = fields.folder === undefined ? undefined : (text(fields, "folder", 1000) ?? "");
    const revisionLabel = text(fields, "revisionLabel", 100);
    const { revisionOfId } = fields;
    const root = typeof revisionOfId === "string" ? await prisma.fileDocument.findFirst({ where: { id: revisionOfId, ...LIVE } }) : null;
    if (revisionOfId !== undefined && revisionOfId !== null && (!root || root.id === id)) throw new HttpError(400, "revisionOfId doesn't match another file");

    await applyOrganize(item, {
      baseName: renameTo(fields, item.fileName),
      folder: folder === folderOf(item.relPath) ? undefined : folder,
      category: text(fields, "category") ?? undefined,
      assetId: fields.assetId as string | null | undefined,
      description: text(fields, "description"),
      needsReview: flag(fields, "needsReview") ?? item.needsReview,
    });
    if (revisionLabel !== undefined) await prisma.fileDocument.update({ where: { id }, data: { revisionLabel } });
    if (revisionOfId === null) await prisma.fileDocument.update({ where: { id }, data: { revisionOfId: null } });
    else if (root && (root.revisionOfId ?? root.id) !== item.revisionOfId) await linkRevision(item, root);
  },

  async drawingSets(_req, id, fields, current) {
    if (current?.info.status === "processing") throw new HttpError(409, "The set is still being processed. Try again when it's finished");
    const name = text(fields, "name", 200);
    if (name === null || (!current && !name)) throw new HttpError(400, "name can't be empty");
    const { fileId } = fields;
    if (fileId !== undefined && fileId !== null) {
      const file = typeof fileId === "string" && (await prisma.fileDocument.findFirst({ where: { id: fileId, ...LIVE }, include: { drawingSet: { select: { id: true } } } }));
      if (!file) throw new HttpError(400, "fileId doesn't match a file");
      if (file.drawingSet && file.drawingSet.id !== id) throw new HttpError(400, "that file is already another set's file");
    }
    const data = { name, description: text(fields, "description"), fileId: fileId as string | null | undefined };
    if (current) return prisma.drawingSet.update({ where: { id }, data });
    // The device has already split it into sheets, so there's nothing for this server to process.
    return prisma.drawingSet.create({ data: { ...data, id, name: name!, status: "ready" } });
  },

  async drawings(_req, id, fields, current) {
    const { setId, sheetNumber } = fields;
    if (setId !== undefined && setId !== null && !(typeof setId === "string" && (await prisma.drawingSet.count({ where: { id: setId } })))) {
      throw new HttpError(400, "setId doesn't match a drawing set");
    }
    if (sheetNumber !== undefined && sheetNumber !== null && !(Number.isInteger(sheetNumber) && (sheetNumber as number) > 0)) {
      throw new HttpError(400, "sheetNumber must be a whole number, 1 or more");
    }
    const data: DrawingData = await parseDrawing(fields, { creating: !current, drawingId: id });
    if (current && data.assetIds) {
      // The device can't see links to assets in the trash. Keep them, so restoring one brings its link back.
      const hidden = await prisma.asset.findMany({ where: { deletedAt: { not: null }, drawings: { some: { id } } }, select: { id: true } });
      data.assetIds.push(...ids(hidden));
    }
    const place = {
      ...(setId !== undefined ? { set: setId ? { connect: { id: setId as string } } : { disconnect: true } } : {}),
      ...(sheetNumber !== undefined ? { sheetNumber: sheetNumber as number | null } : {}),
    };
    if (current) {
      await prisma.drawing.update({ where: { id }, data: { ...toPrisma(data, "update"), ...place } });
    } else {
      // A link can only be made on creating, not cleared: null means leave it out.
      const create = { ...toPrisma({ ...data, fileId: data.fileId ?? undefined }, "create"), ...place, set: setId ? place.set : undefined, id };
      await prisma.drawing.create({ data: create as Parameters<typeof prisma.drawing.create>[0]["data"] });
    }
    for (const touched of new Set([setId, current?.data.setId])) {
      if (typeof touched !== "string") continue;
      const count = await prisma.drawing.count({ where: { setId: touched } });
      await prisma.drawingSet.updateMany({ where: { id: touched, status: "ready" }, data: { sheetCount: count, progress: count } });
    }
  },

  async media(_req, id, fields, current) {
    const assetId = await checkAssetId(fields.assetId);
    const tags = fields.tags === undefined ? undefined : checkTagNames(fields.tags);
    const gpsLat = coordinate(fields, "gpsLat", 90);
    const gpsLon = coordinate(fields, "gpsLon", 180);
    const capturedAt = date(fields, "capturedAt");
    const needsReview = flag(fields, "needsReview");
    const caption = text(fields, "caption");

    const item = await prisma.mediaItem.findUnique({ where: { id } });
    if (!item) throw new HttpError(400, "Upload the photo or video first");
    const name = renameTo(fields, item.fileName);

    // Restoring needn't look its place up again: the row still has it.
    const lat = gpsLat === undefined ? item.gpsLat : gpsLat;
    const lon = gpsLon === undefined ? item.gpsLon : gpsLon;
    if ((lat === null) !== (lon === null)) throw new HttpError(400, "send gpsLat and gpsLon together");
    const moved = lat !== item.gpsLat || lon !== item.gpsLon;
    const geo = moved && lat !== null && lon !== null ? await reverseGeocode(lat, lon).catch(() => null) : null;

    if (name) await renameMediaFile(item, `${name}${path.extname(item.relPath)}`);
    await prisma.mediaItem.update({
      where: { id },
      data: {
        assetId,
        needsReview,
        capturedAt,
        aiDescription: caption,
        ...(moved ? { gpsLat: lat, gpsLon: lon, locationName: geo?.locationName ?? null, address: geo?.address ?? null } : {}),
        ...(current ? {} : { deletedAt: null }),
      },
    });
    if (tags) await setMediaTags(id, tags);
  },

  async inspections(req, id, fields, current) {
    const assetId = (current?.data.assetId as string | undefined) ?? (await checkAssetId(fields.assetId));
    if (!assetId) throw new HttpError(400, "assetId is required");
    if (current && fields.assetId !== undefined && fields.assetId !== assetId) throw new HttpError(400, "An inspection can't move to another asset");
    const { mediaIds, inspectedAt, ...rest } = await parseInspection(fields, assetId);
    if (current) {
      // Photos in the trash stay linked, the same as a drawing's assets.
      const hidden = mediaIds ? ids(await prisma.mediaItem.findMany({ where: { deletedAt: { not: null }, inspections: { some: { id } } }, select: { id: true } })) : [];
      const media = mediaIds && { set: [...mediaIds, ...hidden].map((m) => ({ id: m })) };
      await prisma.inspection.update({ where: { id }, data: { ...rest, inspectedAt, media } });
    } else {
      if (!inspectedAt) throw new HttpError(400, "inspectedAt is required");
      await prisma.inspection.create({
        data: { ...rest, id, assetId, inspectedAt, createdBy: req.user?.username, createdAt: date(fields, "createdAt") ?? undefined, media: { connect: mediaIds?.map((m) => ({ id: m })) } },
      });
    }
    await syncLastInspected(assetId);
  },

  async pins(req, id, fields, current) {
    const { page, ...data } = await parsePin(fields);
    const next = { text: data.text ?? current?.data.text, mediaId: data.mediaId === undefined ? current?.data.mediaId : data.mediaId };
    if (!next.text && !next.mediaId) throw new HttpError(400, "A pin needs a note or a photo");
    if (current) return prisma.drawingPin.update({ where: { id }, data });
    const { drawingId } = fields;
    if (typeof drawingId !== "string" || !(await prisma.drawing.count({ where: { id: drawingId } }))) throw new HttpError(400, "drawingId doesn't match a drawing");
    if (data.x === undefined || data.y === undefined) throw new HttpError(400, "x and y are required");
    // Pins are numbered in the order they were added, which may be some time before this reaches us.
    const createdAt = date(fields, "createdAt") ?? undefined;
    return prisma.drawingPin.create({ data: { ...data, id, drawingId, page, x: data.x, y: data.y, createdBy: req.user?.username, createdAt } });
  },

  async noteLinks(_req, id, fields, current) {
    const url = fields.url === undefined && current ? undefined : parseObsidianUrl(fields.url);
    if (url === null) throw new HttpError(400, "url must be an obsidian:// link");
    const label = text(fields, "label", 200);
    if (current) return prisma.noteLink.update({ where: { id }, data: { url, label: label === null ? noteNameFromUrl(url ?? (current.data.url as string)) : label } });
    const assetId = (await checkAssetId(fields.assetId)) ?? null;
    const drawingId = (fields.drawingId as string | null | undefined) ?? null;
    if (!assetId === !drawingId) throw new HttpError(400, "send exactly one of assetId or drawingId");
    if (drawingId && !(await prisma.drawing.count({ where: { id: drawingId } }))) throw new HttpError(400, "drawingId doesn't match a drawing");
    const same = await prisma.noteLink.findFirst({ where: { url, assetId, drawingId }, select: { id: true } });
    if (same) throw new Exists(same.id);
    return prisma.noteLink.create({ data: { id, url: url!, label: label || noteNameFromUrl(url!), assetId, drawingId } });
  },
};

/** Deletes a record the way the web app does. Returns anything else that went with it, for the audit log. */
const removers: Record<SyncKind, (id: string, current: SyncRecord) => Promise<unknown>> = {
  assetTypes: async (id) => void (await prisma.assetType.delete({ where: { id } })),
  // To the trash, where they can be restored for a while.
  assets: async (id) => void (await prisma.asset.update({ where: { id }, data: { deletedAt: new Date() } })),
  files: async (id) => void (await prisma.fileDocument.update({ where: { id }, data: { deletedAt: new Date() } })),
  media: async (id) => void (await prisma.mediaItem.update({ where: { id }, data: { deletedAt: new Date() } })),
  async drawingSets(id, current) {
    if (current.info.status === "processing") throw new HttpError(409, "Wait for processing to finish before deleting the set");
    const sheets = await prisma.drawing.findMany({ where: { setId: id }, include: { pins: true } });
    await prisma.$transaction([prisma.drawing.deleteMany({ where: { setId: id } }), prisma.drawingSet.delete({ where: { id } })]);
    return sheets;
  },
  async drawings(id) {
    const pins = await prisma.drawingPin.findMany({ where: { drawingId: id } });
    await prisma.drawing.delete({ where: { id } });
    return pins;
  },
  async inspections(id, current) {
    await prisma.inspection.delete({ where: { id } });
    await syncLastInspected(current.data.assetId as string);
  },
  pins: async (id) => void (await prisma.drawingPin.delete({ where: { id } })),
  noteLinks: async (id) => void (await prisma.noteLink.delete({ where: { id } })),
};

// The names the audit log already uses.
const AUDIT: Record<SyncKind, [string, string]> = {
  assetTypes: ["asset-type", "AssetType"],
  assets: ["asset", "Asset"],
  files: ["file", "FileDocument"],
  drawingSets: ["drawing-set", "DrawingSet"],
  drawings: ["drawing", "Drawing"],
  media: ["media", "MediaItem"],
  inspections: ["inspection", "Inspection"],
  pins: ["drawing-pin", "DrawingPin"],
  noteLinks: ["note-link", "NoteLink"],
};
const TRASHED = new Set<SyncKind>(["assets", "files", "media"]);

async function applyChange(req: FastifyRequest, change: Fields): Promise<SyncResult> {
  const kind = change.kind as SyncKind;
  if (!SYNC_KINDS.includes(kind)) throw new HttpError(400, `kind must be one of ${SYNC_KINDS.join(", ")}`);
  const id = checkSyncId(change.id);
  const base = change.base ?? null;
  const where = { kind, id };
  const [action, target] = AUDIT[kind];
  const current = await loadRecord(kind, id);

  if (change.op === "delete") {
    if (!current) return { ...where, status: "ok" };
    if (base !== current.rev) return { ...where, status: "conflict", record: current };
    const went = await removers[kind](id, current);
    // Only some kinds have a trash. For the rest the log keeps what was deleted.
    await logAction(req, `${action}.delete`, target, id, { via: "sync", ...(TRASHED.has(kind) ? { name: current.data.name ?? current.data.fileName } : { was: current.data, with: went }) });
    return { ...where, status: "ok" };
  }
  if (change.op !== "save") throw new HttpError(400, "op must be save or delete");

  const fields = change.fields ?? {};
  if (typeof fields !== "object" || Array.isArray(fields)) throw new HttpError(400, "fields must be an object");
  if (current && base !== current.rev) return { ...where, status: "conflict", record: current };
  if (!current && base !== null) return { ...where, status: "gone" };
  try {
    await savers[kind](req, id, fields as Fields, current);
  } catch (err) {
    if (!(err instanceof Exists)) throw err;
    return { ...where, status: "exists", record: (await loadRecord(kind, err.existingId))! };
  }
  await logAction(req, `${action}.${current ? "update" : "create"}`, target, id, { via: "sync", fields: Object.keys(fields) });
  return { ...where, status: "ok", record: (await loadRecord(kind, id))! };
}

// One batch at a time, so two devices syncing together can't both pass the same revision check.
let last: Promise<unknown> = Promise.resolve();

/** Applies changes in the order given. Each succeeds or fails by itself. */
export function applyChanges(req: FastifyRequest, changes: unknown): Promise<SyncResult[]> {
  const run = async () => {
    if (!Array.isArray(changes) || changes.some((c) => !c || typeof c !== "object")) throw new HttpError(400, "changes must be a list");
    if (changes.length > MAX_CHANGES) throw new HttpError(400, `at most ${MAX_CHANGES} changes at a time`);
    if (changes.filter((c) => c.op === "delete").length > MAX_DELETES) throw new HttpError(400, `at most ${MAX_DELETES} deletes at a time`);
    const results: SyncResult[] = [];
    for (const change of changes as Fields[]) {
      try {
        results.push(await applyChange(req, change));
      } catch (err) {
        const meant = err instanceof HttpError || err instanceof InvalidDrawing || err instanceof OrganizeError;
        if (!meant) req.log.error(err);
        results.push({ kind: change.kind, id: change.id, status: "error", error: meant ? (err as Error).message : "Something went wrong on the server. The details are in its log" });
      }
    }
    return results;
  };
  const result = last.then(run);
  last = result.catch(() => undefined);
  return result;
}
