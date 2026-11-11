import archiver from "archiver";
import type { FastifyInstance } from "fastify";
import fs from "node:fs/promises";
import path from "node:path";
import type { MultipartFile } from "@fastify/multipart";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
import { parseCsv, toCsv } from "../utils/csv.js";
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

type AssetData = Partial<AssetBody>;

/**
 * Whitelists and type-checks an asset create/update body. Previously the
 * raw body went straight to Prisma, so a missing name (or an empty body)
 * surfaced as a 500, and unexpected keys reached the query.
 */
export function parseAssetBody(body: unknown, requireName: boolean): { data: AssetData } | { error: string } {
  if (body === null || body === undefined) body = {};
  if (typeof body !== "object" || Array.isArray(body)) return { error: "body must be a JSON object" };
  const b = body as Record<string, unknown>;
  const data: AssetData = {};

  if (b.name !== undefined || requireName) {
    if (typeof b.name !== "string" || !b.name.trim()) return { error: "name is required" };
    data.name = b.name.trim().slice(0, 200);
  }
  for (const key of ["assetTypeId", "description", "address", "parentId", "serviceAreaGeoJson"] as const) {
    if (b[key] === undefined) continue;
    if (b[key] !== null && typeof b[key] !== "string") return { error: `${key} must be a string or null` };
    data[key] = (b[key] as string | null) || null;
  }
  for (const key of ["lat", "lon", "inspectionIntervalDays"] as const) {
    if (b[key] === undefined) continue;
    if (b[key] === null) {
      data[key] = null;
      continue;
    }
    const n = Number(b[key]);
    if (!Number.isFinite(n)) return { error: `${key} must be a number or null` };
    data[key] = n;
  }
  if (data.lat != null && (data.lat < -90 || data.lat > 90)) return { error: "lat must be between -90 and 90" };
  if (data.lon != null && (data.lon < -180 || data.lon > 180)) return { error: "lon must be between -180 and 180" };
  if (
    data.inspectionIntervalDays != null &&
    (data.inspectionIntervalDays < 1 || !Number.isInteger(data.inspectionIntervalDays))
  ) {
    return { error: "inspectionIntervalDays must be a positive whole number" };
  }
  return { data };
}

export default async function assetRoutes(app: FastifyInstance) {
  app.get("/api/assets", async (req) => {
    const { assetTypeId } = req.query as { assetTypeId?: string };
    const assets = await prisma.asset.findMany({
      where: { deletedAt: null, ...(assetTypeId ? { assetTypeId } : {}) },
      include: {
        assetType: true,
        _count: { select: { mediaItems: { where: { deletedAt: null } }, fileDocuments: { where: { deletedAt: null } }, children: true } },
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

      const data = {
        assetTypeId,
        description: row.description?.trim() || undefined,
        lat: row.lat?.trim() ? Number(row.lat) : undefined,
        lon: row.lon?.trim() ? Number(row.lon) : undefined,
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
      include: { assetType: true, parent: true, children: true },
    });
    if (!asset || asset.deletedAt) return reply.code(404).send({ error: "not found" });
    return asset;
  });

  app.post<{ Body: AssetBody }>("/api/assets", async (req, reply) => {
    const parsed = parseAssetBody(req.body, true);
    if ("error" in parsed) return reply.code(400).send({ error: parsed.error });
    const asset = await prisma.asset.create({ data: { ...parsed.data, name: parsed.data.name! } });
    await logAction(req, "asset.create", "Asset", asset.id, { name: asset.name });
    return reply.code(201).send(asset);
  });

  app.patch<{ Params: { id: string }; Body: Partial<AssetBody> }>(
    "/api/assets/:id",
    async (req, reply) => {
      const asset = await prisma.asset.findUnique({ where: { id: req.params.id } });
      if (!asset) return reply.code(404).send({ error: "not found" });
      const parsed = parseAssetBody(req.body, false);
      if ("error" in parsed) return reply.code(400).send({ error: parsed.error });
      const updated = await prisma.asset.update({ where: { id: req.params.id }, data: parsed.data });
      await logAction(req, "asset.update", "Asset", asset.id, { name: updated.name, changes: parsed.data });
      return updated;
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

  /** Marks an asset as inspected today, for the maintenance-scheduling widget on the Dashboard. */
  app.post<{ Params: { id: string } }>("/api/assets/:id/mark-inspected", async (req, reply) => {
    const asset = await prisma.asset.findUnique({ where: { id: req.params.id } });
    if (!asset || asset.deletedAt) return reply.code(404).send({ error: "not found" });

    const updated = await prisma.asset.update({ where: { id: req.params.id }, data: { lastInspectedAt: new Date() } });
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

    const archive = archiver("zip", { zlib: { level: 9 } });
    archive.on("warning", (err) => req.log.warn(err));
    archive.on("error", (err) => req.log.error(err));
    reply.send(archive);

    // Skip anything missing on disk (moved/deleted since the last scan)
    // rather than letting one bad entry abort the whole archive stream.
    const usedMediaNames = new Set<string>();
    for (const item of asset.mediaItems) {
      const abs = path.join(config.mediaRoot, item.relPath);
      if (await exists(abs)) {
        archive.file(abs, { name: `media/${uniqueEntryName(usedMediaNames, item.fileName)}` });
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

  /**
   * Assets with a maintenance interval set, sorted soonest-due first, for
   * the Dashboard's "inspections due" widget. Due date = last inspection
   * (or asset creation, if never inspected) + the interval.
   */
  app.get("/api/assets/inspections-due", async () => {
    const assets = await prisma.asset.findMany({
      where: { deletedAt: null, inspectionIntervalDays: { not: null } },
      select: { id: true, name: true, inspectionIntervalDays: true, lastInspectedAt: true, createdAt: true },
    });

    const withDueDate = assets.map((asset) => {
      const base = asset.lastInspectedAt ?? asset.createdAt;
      const dueAt = new Date(base.getTime() + asset.inspectionIntervalDays! * 24 * 60 * 60 * 1000);
      return { ...asset, dueAt, overdue: dueAt < new Date() };
    });

    return withDueDate.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
  });

  app.get("/api/asset-types", async () => prisma.assetType.findMany({ orderBy: { label: "asc" } }));

  app.post<{ Body: { key: string; label: string; icon?: string; color?: string } }>(
    "/api/asset-types",
    async (req, reply) => {
      const assetType = await prisma.assetType.create({ data: req.body });
      return reply.code(201).send(assetType);
    },
  );

  app.patch<{ Params: { id: string }; Body: Partial<{ key: string; label: string; icon: string; color: string }> }>(
    "/api/asset-types/:id",
    async (req, reply) => {
      const existing = await prisma.assetType.findUnique({ where: { id: req.params.id } });
      if (!existing) return reply.code(404).send({ error: "not found" });
      return prisma.assetType.update({ where: { id: req.params.id }, data: req.body });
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
