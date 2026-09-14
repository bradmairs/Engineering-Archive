import { getNearestCity } from "offline-geocode-city";
import { config } from "../config.js";
import { prisma } from "../db.js";

// Round coordinates to ~11m precision so nearby shots reuse the same lookup.
const ROUND_PRECISION = 4;

function round(value: number): number {
  return Math.round(value * 10 ** ROUND_PRECISION) / 10 ** ROUND_PRECISION;
}

let lastRequestAt = 0;
const MIN_INTERVAL_MS = 1100; // stay under Nominatim's 1 req/sec usage policy

async function throttle() {
  const wait = lastRequestAt + MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  lastRequestAt = Date.now();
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
    const city = getNearestCity(lat, lon);
    if (!city) return null;
    return {
      locationName: city.cityName,
      address: `${city.cityName}, ${city.countryName} (approximate — offline lookup)`,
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

  try {
    await throttle();
    const url = new URL(config.geocodeEndpoint);
    url.searchParams.set("lat", String(lat));
    url.searchParams.set("lon", String(lon));
    url.searchParams.set("format", "jsonv2");

    const res = await fetch(url, {
      headers: { "User-Agent": config.geocodeUserAgent },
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
    return offlineReverseGeocode(lat, lon);
  }
}
