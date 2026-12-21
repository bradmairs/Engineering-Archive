import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { pdfPageCount } from "./drawingSets.js";
import { inFilesRoot } from "./fileOrganize.js";

// Long side, in pixels: sharp enough to read a title block when zoomed in, at around a megabyte.
const PAGE_PX = 3600;

const cacheDir = () => path.join(config.dataDir, "previews", "drawings");
const running = new Map<string, Promise<string>>();

function render(pdf: string, page: number, out: string): Promise<void> {
  // -singlefile names the output exactly `<out>.jpg`, whatever the page count.
  const args = ["-jpeg", "-jpegopt", "quality=88", "-scale-to", String(PAGE_PX), "-f", String(page), "-l", String(page), "-singlefile", pdf, out];
  return new Promise((resolve, reject) => {
    const proc = spawn("pdftoppm", args, { stdio: "ignore", timeout: 120_000 });
    proc.on("error", reject);
    proc.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`pdftoppm exited with code ${code}`))));
  });
}

export async function drawingPageCount(file: { relPath: string }): Promise<number> {
  const abs = inFilesRoot(file.relPath);
  return abs && /\.pdf$/i.test(abs) ? pdfPageCount(abs) : 0;
}

/** A page of a drawing's PDF as a picture to pin notes on. Made on first view and kept until the file changes. */
export async function drawingPageImage(file: { id: string; relPath: string }, page: number): Promise<string> {
  const abs = inFilesRoot(file.relPath);
  if (!abs) throw new Error("outside the files volume");
  const out = path.join(cacheDir(), `${file.id}-${page}.jpg`);
  const [src, cached] = await Promise.all([fs.stat(abs), fs.stat(out).catch(() => null)]);
  if (cached && cached.mtimeMs >= src.mtimeMs) return out;

  const job =
    running.get(out) ??
    (async () => {
      await fs.mkdir(cacheDir(), { recursive: true });
      const tmp = path.join(cacheDir(), `tmp-${randomUUID()}`);
      try {
        await render(abs, page, tmp);
        await fs.rename(`${tmp}.jpg`, out);
      } finally {
        await fs.rm(`${tmp}.jpg`, { force: true });
      }
      return out;
    })().finally(() => running.delete(out));
  running.set(out, job);
  return job;
}

export async function removeDrawingPages(fileId: string): Promise<void> {
  for (const name of await fs.readdir(cacheDir()).catch(() => [] as string[])) {
    if (name.startsWith(`${fileId}-`)) await fs.rm(path.join(cacheDir(), name), { force: true });
  }
}
