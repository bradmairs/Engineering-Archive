import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";

/**
 * Standards moved to SirisOS and were removed from the archive in 2.0.0 (their
 * tables are dropped by migration). This deletes the reference documents
 * they had uploaded under APP_DATA_DIR/standards-docs, once, and returns how
 * many files went; 0 when the folder is already gone.
 */
export async function removeRetiredStandardsDocs(): Promise<number> {
  const dir = path.join(config.dataDir, "standards-docs");
  const entries = await fs.readdir(dir, { recursive: true, withFileTypes: true }).catch(() => null);
  if (!entries) return 0;
  await fs.rm(dir, { recursive: true, force: true });
  return entries.filter((e) => e.isFile()).length;
}
