import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const DATA_DIR = path.join(process.cwd(), ".vitest-data");
const DB_PATH = path.join(DATA_DIR, "test.db");

/**
 * Runs once before the whole test run: fresh scratch data dirs + a
 * migrated SQLite DB, so every test file starts from the real schema
 * (via the project's own migrations, not a hand-rolled one) rather than
 * `prisma db push`, which can silently drift from what production runs.
 */
export default async function setup() {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  for (const dir of ["media", "files", "appdata"]) {
    fs.mkdirSync(path.join(DATA_DIR, dir), { recursive: true });
  }

  execFileSync("npx", ["prisma", "migrate", "deploy"], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: `file:${DB_PATH}` },
    stdio: "inherit",
  });
}
