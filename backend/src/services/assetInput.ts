import { prisma } from "../db.js";

export const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** The short unique name an asset type is stored under: "Pump Station" → "pump-station". */
export const assetTypeKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || `type-${Date.now()}`;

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

/** Whether nesting `assetId` under `parentId` would make a loop (the parent is already somewhere beneath it). */
export async function wouldLoop(assetId: string, parentId: string): Promise<boolean> {
  let cursor: string | null = parentId;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    if (cursor === assetId) return true;
    seen.add(cursor);
    cursor = (await prisma.asset.findUnique({ where: { id: cursor }, select: { parentId: true } }))?.parentId ?? null;
  }
  return false;
}

export const EDITABLE_ASSET_FIELDS = [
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

export type AssetPatch = Partial<Pick<AssetBody, (typeof EDITABLE_ASSET_FIELDS)[number]>>;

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
export async function parseAssetPatch(assetId: string, body: Record<string, unknown>): Promise<AssetPatch> {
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
