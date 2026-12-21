import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import type { FastifyReply, FastifyRequest } from "fastify";

interface SendFileOptions {
  contentType: string;
  disposition?: string;
  cacheControl?: string;
}

/** `bytes=a-b`, `bytes=a-` and `bytes=-n` against the real size. null = no usable range (send it all); "invalid" = 416. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | "invalid" | null {
  const m = header ? /^bytes=(\d*)-(\d*)$/.exec(header) : null;
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) {
    const length = Math.min(Number(m[2]), size);
    return length > 0 ? { start: size - length, end: size - 1 } : "invalid";
  }
  const start = Number(m[1]);
  // A last byte past the end is allowed and means "to the end" (RFC 9110); some players always ask that way.
  const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (m[2] && Number(m[2]) < start) return null;
  return start < size ? { start, end } : "invalid";
}

/**
 * Streams a file from disk with byte-range support. Sizes come from the disk,
 * not the database, so a file that changed since the last scan still sends
 * correctly; one that's gone is a plain 404 instead of a broken 500.
 */
export async function sendDiskFile(req: FastifyRequest, reply: FastifyReply, absPath: string, opts: SendFileOptions) {
  const stat = await fs.stat(absPath).catch(() => null);
  if (!stat?.isFile()) {
    return reply.code(404).send({ error: "The file isn't on the storage volume right now — it may have been moved, or the volume is offline" });
  }

  reply.header("Content-Type", opts.contentType);
  reply.header("Accept-Ranges", "bytes");
  if (opts.disposition) reply.header("Content-Disposition", opts.disposition);
  if (opts.cacheControl) reply.header("Cache-Control", opts.cacheControl);

  const range = parseRange(req.headers.range, stat.size);
  if (range === "invalid") {
    return reply.code(416).header("Content-Range", `bytes */${stat.size}`).send();
  }
  if (range) {
    reply.code(206);
    reply.header("Content-Range", `bytes ${range.start}-${range.end}/${stat.size}`);
    reply.header("Content-Length", String(range.end - range.start + 1));
    return reply.send(createReadStream(absPath, range));
  }
  reply.header("Content-Length", String(stat.size));
  return reply.send(createReadStream(absPath));
}
