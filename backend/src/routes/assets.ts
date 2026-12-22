import archiver, { type EntryData } from "archiver";
import type { FastifyInstance } from "fastify";
import fs from "node:fs/promises";
import path from "node:path";
import type { MultipartFile } from "@fastify/multipart";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
import { inspectionsDue, syncLastInspected } from "../services/inspections.js";
import { parseCsv, toCsv } from "../utils/csv.js";
import { parseCoordinate } from "../utils/validate.js";
import { contentDisposition } from "../utils/contentDisposition.js";

async function exists(absPath: string): Promise<boolean> {
  return fs
    .access(absPath)
    .then(() => true)
    .catch(() => false);
}

function sanitizeAssetName(name: string): string {
  return name.replace(/[/\\:*?"<>|]/g, "_").trim() || "asset";
}

/** Appends a numeric suffix to keep zip entry names unique within a folder. */
function uniqueEntryName(used: Set<string>, fileName: string): string {
  if (!used.has(fileName)) {
    used.add(fileName);
    return fileName;
  }
  const ext = path.extname(fileName);
  const base = fileName.slice(0, fileName.length - ext.length);
  let n = 2;
  let candidate = `${base} (${n})${ext}`;
  while (used.has(candidate)) {
    n++;
    candidate = `${base} (${n})${ext}`;
  }
  used.add(candidate);
  return candidate;
}

interface AssetBody {
  name: string;
  assetTypeId?: string | null;
  description?: string | null;
  lat?: number | null;
  lon?: number | null;
  address?: string | null;
  parentId?: string | null;
  inspectionIntervalDays?: number | null;
  serviceAreaGeoJson?: string | null;
}

// Assets in the trash stay linked (restoring one puts it back in place) but aren't shown.
const ASSET_DETAIL_INCLUDE = { assetType: true, parent: true, children: { where: { deletedAt: null } } } as const;

function withoutTrashedParent<T extends { parent: { deletedAt: Date | null } | null }>(asset: T): T {
  return asset.parent?.deletedAt ? { ...asset, parent: null } : asset;
}

/** Whether nesting `assetId` under `parentId` would make a loop (the parent is already somewhere beneath it). */
async function wouldLoop(assetId: string, parentId: string): Promise<boolean> {
  let cursor: string | null = parentId;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    if (cursor === assetId) return true;
    seen.add(cursor);
    cursor = (await prisma.asset.findUnique({ where: { id: cursor }, select: { parentId: true } }))?.parentId ?? null;
  }
  return false;
}

const EDITABLE_ASSET_FIELDS = [
  "name",
  "assetTypeId",
  "description",
  "lat",
  "lon",
  "address",
  "parentId",
  "inspectionIntervalDays",
  "serviceAreaGeoJson",
] as const;

type AssetPatch = Partial<Pick<AssetBody, (typeof EDITABLE_ASSET_FIELDS)[number]>>;

function optionalText(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string") throw new Error("must be text");
  return value.trim() || null;
}

function coordinate(value: unknown, limit: number): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > limit) {
    throw new Error(`must be a number between -${limit} and ${limit}`);
  }
  return value;
}

/**
 * Validates a PATCH body against an existing asset and returns only the
 * whitelisted, normalized fields it changes. Throws with a user-facing
 * message on the first invalid field.
 */
async function parseAssetPatch(assetId: string, body: Record<string, unknown>): Promise<AssetPatch> {
  const data: AssetPatch = {};
  const field = (key: string, fn: () => unknown) => {
    try {
      return fn();
    } catch (err) {
      throw new Error(`${key} ${(err as Error).message}`);
    }
  };

  if (body.name !== undefined) {
    const name = field("name", () => optionalText(body.name));
    if (!name) throw new Error("name can't be empty");
    data.name = name as string;
  }
  if (body.description !== undefined) data.description = field("description", () => optionalText(body.description)) as string | null;
  if (body.address !== undefined) data.address = field("address", () => optionalText(body.address)) as string | null;
  if (body.lat !== undefined) data.lat = field("lat", () => coordinate(body.lat, 90)) as number | null;
  if (body.lon !== undefined) data.lon = field("lon", () => coordinate(body.lon, 180)) as number | null;

  if (body.assetTypeId !== undefined) {
    if (body.assetTypeId === null) {
      data.assetTypeId = null;
    } else {
      const type = typeof body.assetTypeId === "string" ? await prisma.assetType.findUnique({ where: { id: body.assetTypeId } }) : null;
      if (!type) throw new Error("assetTypeId doesn't match an asset type");
      data.assetTypeId = type.id;
    }
  }

  if (body.parentId !== undefined) {
    if (body.parentId === null) {
      data.parentId = null;
    } else {
      if (body.parentId === assetId) throw new Error("an asset can't be its own parent");
      const parent =
        typeof body.parentId === "string" ? await prisma.asset.findUnique({ where: { id: body.parentId } }) : null;
      if (!parent || parent.deletedAt) throw new Error("parentId doesn't match an asset");
      if (await wouldLoop(assetId, parent.id)) throw new Error("that parent is already nested under this asset");
      data.parentId = parent.id;
    }
  }

  if (body.inspectionIntervalDays !== undefined) {
    const days = body.inspectionIntervalDays;
    if (days !== null && (typeof days !== "number" || !Number.isInteger(days) || days < 1)) {
      throw new Error("inspectionIntervalDays must be a whole number of days, 1 or more");
    }
    data.inspectionIntervalDays = days as number | null;
  }

  if (body.serviceAreaGeoJson !== undefined) {
    const raw = field("serviceAreaGeoJson", () => optionalText(body.serviceAreaGeoJson)) as string | null;
    if (raw) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new Error("serviceAreaGeoJson isn't valid JSON");
      }
      if (!parsed || typeof parsed !== "object" || typeof (parsed as { type?: unknown }).type !== "string") {
        throw new Error("serviceAreaGeoJson must be a GeoJSON object with a type");
      }
    }
    data.serviceAreaGeoJson = raw;
  }

  return data;
}

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export default async function assetRoutes(app: FastifyInstance) {
  app.get("/api/assets", async (req) => {
    const { assetTypeId } = req.query as { assetTypeId?: string };
    const assets = await prisma.asset.findMany({
      where: { deletedAt: null, ...(assetTypeId ? { assetTypeId } : {}) },
      include: {
        assetType: true,
        _count: { select: { mediaItems: { where: { deletedAt: null } }, fileDocuments: { where: { deletedAt: null } }, children: { where: { deletedAt: null } } } },
      },
      orderBy: { name: "asc" },
    });
    return assets;
  });

  /**
   * Bulk-creates/updates assets from a CSV upload — the reverse of
   * export.csv, using the same column names (only `name` is required; the
   * rest are optional). Rows are matched to existing assets by exact `name`
   * match (case-sensitive) and updated in place; anything new is created.
   * `type`/`parent` are resolved by matching an existing AssetType.label /
   * Asset.name (also case-sensitive) — neither is auto-created, so a typo
   * just leaves that field unset and shows up as a warning in the response
   * rather than silently creating a near-duplicate type/asset.
   */
  app.post("/api/assets/import.csv", async (req, reply) => {
    let filePart: MultipartFile | undefined;
    try {
      filePart = await req.file();
    } catch {
      // no file part at all
    }
    if (!filePart) return reply.code(400).send({ error: "No file uploaded (expected a 'file' part)" });

    const text = (await filePart.toBuffer()).toString("utf-8");
    const rows = parseCsv(text);
    if (!rows.length) return reply.code(400).send({ error: "CSV has no data rows" });

    const assetTypes = await prisma.assetType.findMany();
    const typeByLabel = new Map(assetTypes.map((t) => [t.label, t.id]));

    let created = 0;
    let updated = 0;
    const warnings: string[] = [];

    // Pass 1: create/update every named asset so pass 2 can resolve parents
    // by name regardless of what order they appear in the file.
    for (const [i, row] of rows.entries()) {
      const name = row.name?.trim();
      if (!name) {
        warnings.push(`Row ${i + 2}: missing name, skipped`);
        continue;
      }

      let assetTypeId: string | null | undefined;
      if (row.type?.trim()) {
        assetTypeId = typeByLabel.get(row.type.trim());
        if (!assetTypeId) warnings.push(`Row ${i + 2} (${name}): asset type "${row.type}" not found, left unset`);
      }

      const coordinateCell = (key: "lat" | "lon", limit: number) => {
        const parsed = parseCoordinate(row[key]?.trim(), key, limit);
        if (parsed.ok) return parsed.value;
        warnings.push(`Row ${i + 2} (${name}): ${parsed.error}, left unset`);
        return undefined;
      };

      const data = {
        assetTypeId,
        description: row.description?.trim() || undefined,
        lat: coordinateCell("lat", 90),
        lon: coordinateCell("lon", 180),
        address: row.address?.trim() || undefined,
      };

      const existing = await prisma.asset.findFirst({ where: { name, deletedAt: null } });
      if (existing) {
        await prisma.asset.update({ where: { id: existing.id }, data });
        updated++;
      } else {
        await prisma.asset.create({ data: { name, ...data } });
        created++;
      }
    }

    // Pass 2: resolve parent-by-name now that every row's asset exists.
    for (const [i, row] of rows.entries()) {
      const name = row.name?.trim();
      const parentName = row.parent?.trim();
      if (!name || !parentName) continue;

      const [asset, parent] = await Promise.all([
        prisma.asset.findFirst({ where: { name, deletedAt: null } }),
        prisma.asset.findFirst({ where: { name: parentName, deletedAt: null } }),
      ]);
      if (!asset) continue;
      if (!parent) {
        warnings.push(`Row ${i + 2} (${name}): parent asset "${parentName}" not found, left unset`);
        continue;
      }
      if (parent.id === asset.id) {
        warnings.push(`Row ${i + 2} (${name}): can't be its own parent, left unset`);
        continue;
      }
      if (await wouldLoop(asset.id, parent.id)) {
        warnings.push(`Row ${i + 2} (${name}): parent "${parentName}" is already nested under it, left unset`);
        continue;
      }
      await prisma.asset.update({ where: { id: asset.id }, data: { parentId: parent.id } });
    }

    await logAction(req, "asset.import-csv", "Asset", null, { created, updated, warnings: warnings.length });
    return { created, updated, warnings };
  });

  /** Exports the full asset list as CSV. */
  app.get("/api/assets/export.csv", async (_req, reply) => {
    const assets = await prisma.asset.findMany({
      where: { deletedAt: null },
      include: {
        assetType: true,
        parent: { select: { name: true } },
        _count: { select: { mediaItems: { where: { deletedAt: null } }, fileDocuments: { where: { deletedAt: null } } } },
      },
      orderBy: { name: "asc" },
    });

    const csv = toCsv(
      ["name", "type", "parent", "description", "lat", "lon", "address", "mediaCount", "fileCount"],
      assets.map((a) => ({
        name: a.name,
        type: a.assetType?.label ?? "",
        parent: a.parent?.name ?? "",
        description: a.description ?? "",
        lat: a.lat ?? "",
        lon: a.lon ?? "",
        address: a.address ?? "",
        mediaCount: a._count.mediaItems,
        fileCount: a._count.fileDocuments,
      })),
    );

    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("Content-Disposition", 'attachment; filename="assets-export.csv"');
    return reply.send(csv);
  });

  app.get<{ Params: { id: string } }>("/api/assets/:id", async (req, reply) => {
    const asset = await prisma.asset.findUnique({
      where: { id: req.params.id },
      include: ASSET_DETAIL_INCLUDE,
    });
    if (!asset || asset.deletedAt) return reply.code(404).send({ error: "not found" });
    return withoutTrashedParent(asset);
  });

  app.post<{ Body: Record<string, unknown> }>("/api/assets", async (req, reply) => {
    let data: AssetPatch;
    try {
      // Same whitelist and checks as editing; a new asset has no children, so any existing parent is fine.
      data = await parseAssetPatch("", { ...(req.body ?? {}), name: req.body?.name ?? "" });
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
    const asset = await prisma.asset.create({ data: { ...data, name: data.name! } });
    await logAction(req, "asset.create", "Asset", asset.id, { name: asset.name });
    return reply.code(201).send(asset);
  });

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>(
    "/api/assets/:id",
    async (req, reply) => {
      const asset = await prisma.asset.findUnique({ where: { id: req.params.id } });
      if (!asset || asset.deletedAt) return reply.code(404).send({ error: "not found" });

      let data: AssetPatch;
      try {
        data = await parseAssetPatch(asset.id, req.body ?? {});
      } catch (err) {
        return reply.code(400).send({ error: (err as Error).message });
      }

      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const key of EDITABLE_ASSET_FIELDS) {
        if (data[key] !== undefined && data[key] !== asset[key]) changes[key] = { from: asset[key], to: data[key] };
      }

      const updated = await prisma.asset.update({
        where: { id: asset.id },
        data,
        include: ASSET_DETAIL_INCLUDE,
      });
      if (Object.keys(changes).length) {
        await logAction(req, "asset.update", "Asset", asset.id, { name: updated.name, changes });
      }
      return withoutTrashedParent(updated);
    },
  );

  /**
   * Soft-deletes an asset — moved to Trash (see routes/trash.ts), not
   * actually removed until restored or purged after
   * config.trashRetentionDays. Its media/files/reports are left exactly as
   * they are (still pointing at it); only the asset itself is hidden from
   * listings until restored.
   */
  app.delete<{ Params: { id: string } }>("/api/assets/:id", async (req, reply) => {
    const asset = await prisma.asset.findUnique({ where: { id: req.params.id } });
    if (!asset || asset.deletedAt) return reply.code(404).send({ error: "not found" });

    await prisma.asset.update({ where: { id: req.params.id }, data: { deletedAt: new Date() } });
    await logAction(req, "asset.delete", "Asset", asset.id, { name: asset.name });
    return reply.code(204).send();
  });

  /** Records an inspection today with nothing else to say. The fuller form is routes/inspections.ts. */
  app.post<{ Params: { id: string } }>("/api/assets/:id/mark-inspected", async (req, reply) => {
    const asset = await prisma.asset.findUnique({ where: { id: req.params.id } });
    if (!asset || asset.deletedAt) return reply.code(404).send({ error: "not found" });

    await prisma.inspection.create({ data: { assetId: asset.id, inspectedAt: new Date(), createdBy: req.user?.username } });
    const updated = await syncLastInspected(asset.id);
    await logAction(req, "asset.mark-inspected", "Asset", asset.id, { name: asset.name });
    return updated;
  });

  /** Streams every original media file and file document for an asset as a single zip. */
  app.get<{ Params: { id: string } }>("/api/assets/:id/export", async (req, reply) => {
    const asset = await prisma.asset.findUnique({
      where: { id: req.params.id },
      include: { mediaItems: { where: { deletedAt: null } }, fileDocuments: { where: { deletedAt: null } } },
    });
    if (!asset || asset.deletedAt) return reply.code(404).send({ error: "not found" });

    const zipName = `${sanitizeAssetName(asset.name)}.zip`;
    reply.header("Content-Type", "application/zip");
    reply.header("Content-Disposition", contentDisposition("attachment", zipName));

    const archive = archiver("zip", { zlib: { level: 6 } });
    archive.on("warning", (err) => req.log.warn(err));
    archive.on("error", (err) => req.log.error(err));
    // Stop reading files off the NAS once the download is cancelled.
    reply.raw.on("close", () => {
      if (!reply.raw.writableFinished) archive.abort();
    });
    reply.send(archive);

    // Skip anything missing on disk (moved/deleted since the last scan)
    // rather than letting one bad entry abort the whole archive stream.
    const usedMediaNames = new Set<string>();
    for (const item of asset.mediaItems) {
      const abs = path.join(config.mediaRoot, item.relPath);
      if (await exists(abs)) {
        archive.file(abs, { name: `media/${uniqueEntryName(usedMediaNames, item.fileName)}`, store: true } as EntryData & { store: boolean });
      }
    }
    const usedFileNames = new Set<string>();
    for (const doc of asset.fileDocuments) {
      const abs = path.join(config.filesRoot, doc.relPath);
      if (await exists(abs)) {
        archive.file(abs, { name: `files/${uniqueEntryName(usedFileNames, doc.fileName)}` });
      }
    }
    await archive.finalize();
  });

  /** For the Dashboard's "inspections due" widget. */
  app.get("/api/assets/inspections-due", async () => inspectionsDue());

  app.get("/api/asset-types", async () => prisma.assetType.findMany({ orderBy: { label: "asc" } }));

  app.post<{ Body: { key: string; label: string; icon?: string; color?: string } }>(
    "/api/asset-types",
    async (req, reply) => {
      const label = typeof req.body.label === "string" ? req.body.label.trim() : "";
      if (!label) return reply.code(400).send({ error: "label can't be empty" });
      const rawKey = typeof req.body.key === "string" && req.body.key.trim() ? req.body.key.trim() : label;
      const key = rawKey.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || `type-${Date.now()}`;
      const color = req.body.color ?? null;
      if (color !== null && (typeof color !== "string" || !HEX_COLOR.test(color))) {
        return reply.code(400).send({ error: "color must be a hex color like #1d4ed8" });
      }
      const icon = typeof req.body.icon === "string" ? req.body.icon : null;
      if (await prisma.assetType.findUnique({ where: { key } })) {
        return reply.code(409).send({ error: "There's already an asset type with that name" });
      }
      const assetType = await prisma.assetType.create({ data: { key, label, icon, color } });
      await logAction(req, "asset-type.create", "AssetType", assetType.id, { label });
      return reply.code(201).send(assetType);
    },
  );

  app.patch<{ Params: { id: string }; Body: { label?: unknown; color?: unknown } }>(
    "/api/asset-types/:id",
    async (req, reply) => {
      const existing = await prisma.assetType.findUnique({ where: { id: req.params.id } });
      if (!existing) return reply.code(404).send({ error: "not found" });

      const { label, color } = req.body ?? {};
      const data: { label?: string; color?: string | null } = {};
      if (label !== undefined) {
        if (typeof label !== "string" || !label.trim()) return reply.code(400).send({ error: "label can't be empty" });
        data.label = label.trim();
      }
      if (color !== undefined) {
        if (color !== null && (typeof color !== "string" || !HEX_COLOR.test(color))) {
          return reply.code(400).send({ error: "color must be a hex color like #1d4ed8" });
        }
        data.color = color;
      }

      const updated = await prisma.assetType.update({ where: { id: existing.id }, data });
      await logAction(req, "asset-type.update", "AssetType", existing.id, {
        label: updated.label,
        ...(data.label !== undefined && data.label !== existing.label ? { fromLabel: existing.label } : {}),
        ...(data.color !== undefined && data.color !== existing.color ? { fromColor: existing.color, toColor: data.color } : {}),
      });
      return updated;
    },
  );

  app.delete<{ Params: { id: string } }>("/api/asset-types/:id", async (req, reply) => {
    const existing = await prisma.assetType.findUnique({ where: { id: req.params.id } });
    if (!existing) return reply.code(404).send({ error: "not found" });
    // The Asset.assetTypeId FK is ON DELETE SET NULL, so deleting a type in
    // use silently clears it on every asset that had it — report the count
    // so the caller can warn before that happens instead of finding out after.
    const unassignedCount = await prisma.asset.count({ where: { assetTypeId: req.params.id } });
    await prisma.assetType.delete({ where: { id: req.params.id } });
    await logAction(req, "asset-type.delete", "AssetType", existing.id, { label: existing.label, unassignedCount });
    return { unassignedCount };
  });
}
