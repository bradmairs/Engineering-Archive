import fs from "node:fs/promises";

/** True only when the file is definitely gone. "Can't tell" (permissions, a stale or dropped network share) is not gone. */
export async function isGone(absPath: string): Promise<boolean> {
  return fs.stat(absPath).then(
    () => false,
    (err: NodeJS.ErrnoException) => err.code === "ENOENT" || err.code === "ENOTDIR",
  );
}

/**
 * Whether a storage volume looks mounted: readable and not empty. An
 * unmounted NAS share usually leaves an empty folder behind, which is
 * indistinguishable from "everything was deleted" one file at a time.
 */
export async function volumeOnline(root: string): Promise<boolean> {
  try {
    return (await fs.readdir(root)).length > 0;
  } catch {
    return false;
  }
}
