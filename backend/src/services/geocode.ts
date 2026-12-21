import { config } from "../config.js";
import { prisma } from "../db.js";
import { nearestCity } from "./nearestCity.js";

// Round coordinates to ~11m precision so nearby shots reuse the same lookup.
const ROUND_PRECISION = 4;

function round(value: number): number {
  return Math.round(value * 10 ** ROUND_PRECISION) / 10 ** ROUND_PRECISION;
}

let lastRequestAt = 0;
const MIN_INTERVAL_MS = 1100; // stay under Nominatim's 1 req/sec usage policy

const REQUEST_TIMEOUT_MS = 10_000;
const OFFLINE_PAUSE_MS = 10 * 60_000;
let offlineUntil = 0; // after a failed connection, skip straight to the offline lookup for a while

async function throttle() {
  // The slot is claimed before waiting, so lookups at the same moment queue up instead of going together.
  const slot = Math.max(Date.now(), lastRequestAt + MIN_INTERVAL_MS);
  lastRequestAt = slot;
  if (slot > Date.now()) await new Promise((resolve) => setTimeout(resolve, slot - Date.now()));
}

export interface GeocodeResult {
  locationName: string | null;
  address: string | null;
}

/**
 * Nearest-city lookup from a small bundled offline dataset (no network
 * call) — used when online geocoding is disabled or unreachable. Only gives
 * a city/country, not a street address, but that's still far more useful
 * than nothing for a server that won't always have internet access.
 */
function offlineReverseGeocode(lat: number, lon: number): GeocodeResult | null {
  try {
    const city = nearestCity(lat, lon);
    if (!city) return null;
    return {
      locationName: city.name,
      address: `${city.name}, ${city.country} (approximate — offline lookup)`,
    };
  } catch {
    return null;
  }
}

export async function reverseGeocode(
  lat: number,
  lon: number,
): Promise<GeocodeResult | null> {
  if (!config.enableGeocoding) return offlineReverseGeocode(lat, lon);

  const latRounded = round(lat);
  const lonRounded = round(lon);

  const cached = await prisma.geocodeCache.findUnique({
    where: { latRounded_lonRounded: { latRounded, lonRounded } },
  });
  if (cached) {
    return { locationName: cached.locationName, address: cached.address };
  }

  if (Date.now() < offlineUntil) return offlineReverseGeocode(lat, lon);

  try {
    await throttle();
    const url = new URL(config.geocodeEndpoint);
    url.searchParams.set("lat", String(lat));
    url.searchParams.set("lon", String(lon));
    url.searchParams.set("format", "jsonv2");

    const res = await fetch(url, {
      headers: { "User-Agent": config.geocodeUserAgent },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) return offlineReverseGeocode(lat, lon);

    const data = (await res.json()) as {
      display_name?: string;
      address?: Record<string, string>;
    };

    const addr = data.address ?? {};
    const locationName =
      addr.suburb ?? addr.town ?? addr.village ?? addr.city ?? addr.county ?? null;

    const result: GeocodeResult = {
      locationName,
      address: data.display_name ?? null,
    };

    // Only genuine Nominatim results are cached — an offline fallback result
    // is cheap enough to recompute every time, and never caching it means a
    // later online lookup for the same spot isn't blocked by a stale entry.
    await prisma.geocodeCache.upsert({
      where: { latRounded_lonRounded: { latRounded, lonRounded } },
      create: { latRounded, lonRounded, ...result },
      update: result,
    });

    return result;
  } catch {
    // Nominatim unreachable (offline server, DNS failure, timeout, etc.)
    offlineUntil = Date.now() + OFFLINE_PAUSE_MS;
    return offlineReverseGeocode(lat, lon);
  }
}
