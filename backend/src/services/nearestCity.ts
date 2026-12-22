import { getBaseDataCities } from "offline-geocode-city";
import s2 from "s2-geometry";
import { haversineMeters } from "./geo.js";

interface City {
  name: string;
  country: string;
  lat: number;
  lon: number;
}

// Further than this, the nearest city says nothing useful about where the photo was taken.
const MAX_DISTANCE_M = 250_000;

let cities: City[] | undefined;

/**
 * The nearest city in the bundled offline list, by distance. The package's
 * own getNearestCity() steps from map cell to map cell in one direction until
 * it hits a city, which put Echuca, Victoria in Papua New Guinea.
 */
export function nearestCity(lat: number, lon: number): City | null {
  cities ??= Object.entries(getBaseDataCities()).map(([cell, [name, , country]]) => {
    const at = s2.S2.keyToLatLng(cell);
    return { name: String(name), country: String(country), lat: at.lat, lon: at.lng };
  });
  let best: City | null = null;
  let bestDistance = MAX_DISTANCE_M;
  for (const city of cities) {
    if (Math.abs(city.lat - lat) > 2.5) continue; // over 250 km north or south: skip the expensive sum
    const distance = haversineMeters(lat, lon, city.lat, city.lon);
    if (distance < bestDistance) [best, bestDistance] = [city, distance];
  }
  return best;
}
