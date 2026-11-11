import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { decodeDib } from "../utils/dib.js";

const WIDTH = 480;
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".tif", ".tiff", ".gif", ".webp", ".heic", ".heif"]);
const DWG_SENTINEL = Buffer.from([0x1f, 0x25, 0x6d, 0x07, 0xd4, 0x36, 0x28, 0x28, 0x9d, 0x57, 0xca, 0x3f, 0x9d, 0x44, 0x10, 0x2b]);

/** File types a preview can be made for (others get an icon in the UI). */
export function canHaveThumbnail(fileName: string): boolean {
  const ext = path.extname(fileName).toLowerCase();
  return ext === ".pdf" || ext === ".dwg" || ext === ".dxf" || IMAGE_EXTENSIONS.has(ext);
}

function run(cmd: string, args: string[]): Promise<number> {
  return new Promise((resolve) => {
    const proc = spawn(cmd, args, { stdio: "ignore" });
    proc.on("error", () => resolve(-1));
    proc.on("close", (code) => resolve(code ?? -1));
  });
}

async function pdfFirstPage(abs: string): Promise<Buffer | null> {
  const dir = path.join(os.tmpdir(), `fthumb-${randomUUID()}`);
  await fs.mkdir(dir, { recursive: true });
  try {
    await run("pdftoppm", ["-png", "-f", "1", "-l", "1", "-scale-to", String(WIDTH * 2), abs, path.join(dir, "p")]);
    const file = (await fs.readdir(dir)).find((f) => f.endsWith(".png"));
    return file ? await fs.readFile(path.join(dir, file)) : null;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * The preview AutoCAD embeds in a DWG: the 4-byte "image seeker" at offset
 * 0x0D points to a sentinel-prefixed table of images (code 2 = BMP DIB,
 * 6 = PNG). Only the first ~4 MB is read, which covers where it lives.
 */
async function dwgPreview(abs: string): Promise<Buffer | null> {
  const handle = await fs.open(abs, "r");
  try {
    const { size } = await handle.stat();
    const head = Buffer.alloc(Math.min(size, 4 * 1024 * 1024));
    await handle.read(head, 0, head.length, 0);
    if (head.length < 0x11 || head.toString("latin1", 0, 2) !== "AC") return null;
    const seeker = head.readUInt32LE(0x0d);
    if (!seeker || seeker + 21 > head.length || !head.subarray(seeker, seeker + 16).equals(DWG_SENTINEL)) return null;
    const count = head[seeker + 20];
    let bmp: Buffer | null = null;
    for (let i = 0; i < count; i++) {
      const e = seeker + 21 + i * 9;
      if (e + 9 > head.length) break;
      const code = head[e];
      const start = head.readUInt32LE(e + 1);
      const len = head.readUInt32LE(e + 5);
      if (!len || start + len > head.length) continue;
      const data = head.subarray(start, start + len);
      if (code === 6) return Buffer.from(data); // PNG — best option
      if (code === 2) bmp = Buffer.from(data);
    }
    return bmp ? dibToPng(bmp) : null;
  } finally {
    await handle.close();
  }
}

/** The THUMBNAILIMAGE section of a DXF: a DIB written as hex in group-310 lines. */
async function dxfPreview(abs: string): Promise<Buffer | null> {
  const text = await fs.readFile(abs, "latin1");
  const start = text.indexOf("THUMBNAILIMAGE");
  if (start === -1) return null;
  const end = text.indexOf("ENDSEC", start);
  const lines = text.slice(start, end === -1 ? undefined : end).split(/\r?\n/);
  let hex = "";
  for (let i = 0; i < lines.length - 1; i++) {
    if (lines[i].trim() === "310") hex += lines[i + 1].trim();
  }
  return hex ? dibToPng(Buffer.from(hex, "hex")) : null;
}

async function dibToPng(dib: Buffer): Promise<Buffer | null> {
  const img = decodeDib(dib);
  if (!img) return null;
  return sharp(img.rgb, { raw: { width: img.width, height: img.height, channels: 3 } }).png().toBuffer();
}

// Previews are generated on demand (the Files list asks for a page of them
// at once), so cap how many pdftoppm/sharp jobs run at the same time.
let active = 0;
const waiting: (() => void)[] = [];
async function limited<T>(job: () => Promise<T>): Promise<T> {
  if (active >= 3) await new Promise<void>((resolve) => waiting.push(resolve));
  active++;
  try {
    return await job();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

/**
 * Returns the absolute path of a JPEG preview for a file document, making
 * (and caching) it the first time. Null when no preview can be made; that
 * outcome is remembered until the file changes, so it isn't retried on
 * every page load.
 */
export async function fileThumbnail(doc: {
  id: string;
  relPath: string;
  fileName: string;
  modifiedAt: Date;
  thumbnailPath: string | null;
  thumbnailTriedAt: Date | null;
}): Promise<string | null> {
  if (doc.thumbnailPath) {
    const abs = path.join(config.thumbnailDir, doc.thumbnailPath);
    if (await fs.access(abs).then(() => true, () => false)) return abs;
  } else if (doc.thumbnailTriedAt && doc.thumbnailTriedAt >= doc.modifiedAt) {
    return null;
  }
  if (!canHaveThumbnail(doc.fileName)) return null;

  return limited(async () => {
    const src = path.join(config.filesRoot, doc.relPath);
    const ext = path.extname(doc.fileName).toLowerCase();
    let image: Buffer | null = null;
    try {
      if (ext === ".pdf") image = await pdfFirstPage(src);
      else if (ext === ".dwg") image = await dwgPreview(src);
      else if (ext === ".dxf") image = await dxfPreview(src);
      else image = await fs.readFile(src);
    } catch {
      image = null;
    }

    let rel: string | null = null;
    if (image) {
      rel = `files/${doc.id}.jpg`;
      const dest = path.join(config.thumbnailDir, rel);
      try {
        await fs.mkdir(path.dirname(dest), { recursive: true });
        await sharp(image, { failOn: "none" })
          .rotate()
          .flatten({ background: "#ffffff" })
          .resize({ width: WIDTH, height: WIDTH, fit: "inside", withoutEnlargement: true })
          .jpeg({ quality: 80 })
          .toFile(dest);
      } catch {
        rel = null;
      }
    }
    await prisma.fileDocument.update({
      where: { id: doc.id },
      data: { thumbnailPath: rel, thumbnailTriedAt: new Date() },
    });
    return rel ? path.join(config.thumbnailDir, rel) : null;
  });
}
