import path from "node:path";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { haversineMeters } from "./geo.js";

export async function findNearestAsset(lat: number, lon: number): Promise<string | null> {
  const assets = await prisma.asset.findMany({
    where: { deletedAt: null, lat: { not: null }, lon: { not: null } },
    select: { id: true, lat: true, lon: true },
  });

  let best: { id: string; distance: number } | null = null;
  for (const asset of assets) {
    if (asset.lat === null || asset.lon === null) continue;
    const distance = haversineMeters(lat, lon, asset.lat, asset.lon);
    if (distance <= config.assetMatchRadiusMeters && (!best || distance < best.distance)) {
      best = { id: asset.id, distance };
    }
  }
  return best?.id ?? null;
}

export async function findAssetByFolderName(relPath: string): Promise<string | null> {
  const segments = path.dirname(relPath).split("/").filter((s) => s && s !== ".");
  if (segments.length === 0) return null;

  // Try the most specific (deepest) folder first, then walk up.
  for (const segment of [...segments].reverse()) {
    const match = await prisma.asset.findFirst({
      where: { name: { equals: segment }, deletedAt: null },
    });
    if (match) return match.id;
  }
  return null;
}

/** GPS proximity first, then ancestor-folder-name match. */
export async function resolveAsset(
  relPath: string,
  gpsLat?: number,
  gpsLon?: number,
): Promise<string | null> {
  if (gpsLat !== undefined && gpsLon !== undefined) {
    const byGps = await findNearestAsset(gpsLat, gpsLon);
    if (byGps) return byGps;
  }
  return findAssetByFolderName(relPath);
}
