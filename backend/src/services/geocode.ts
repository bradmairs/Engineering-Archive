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

export async function reverseGeocode(
  lat: number,
  lon: number,
): Promise<GeocodeResult | null> {
  if (!config.enableGeocoding) return null;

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
    if (!res.ok) return null;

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

    await prisma.geocodeCache.upsert({
      where: { latRounded_lonRounded: { latRounded, lonRounded } },
      create: { latRounded, lonRounded, ...result },
      update: result,
    });

    return result;
  } catch {
    return null;
  }
}
