import type { AuthUser } from "../api/types";

// The little the Upload page needs to work with no connection: who's signed in, and the asset names to pick from.
const USER = "offline:user";
const ASSETS = "offline:assets";

function read<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // no room or storage blocked: offline just knows less
  }
}

export interface AssetName {
  id: string;
  name: string;
}

export const cachedUser = () => read<AuthUser>(USER);
export const cacheUser = (user: AuthUser) => write(USER, { username: user.username, role: user.role });
export const cachedAssets = () => read<AssetName[]>(ASSETS) ?? [];
export const cacheAssets = (assets: AssetName[]) => write(ASSETS, assets.map(({ id, name }) => ({ id, name })));
export function clearOfflineCache() {
  try {
    localStorage.removeItem(USER);
    localStorage.removeItem(ASSETS);
  } catch {
    // nothing stored then
  }
}
