import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { config } from "../src/config.js";
import { prisma } from "../src/db.js";
import { applyExifOffset } from "../src/services/metadata.js";
import { nearestCity } from "../src/services/nearestCity.js";
import { failInterruptedScans, scanFinished, startScan } from "../src/services/scanner.js";
import { parseRange } from "../src/utils/sendFile.js";
import { trustProxyHops } from "../src/utils/trustProxy.js";
import { rangeEnd } from "../src/utils/validate.js";
import { login, resetDb } from "./helpers.js";

const media = (rel: string) => path.join(config.mediaRoot, rel);
const file = (rel: string) => path.join(config.filesRoot, rel);

async function emptyDir(dir: string) {
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
}

async function put(abs: string, content: Buffer | string) {
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, content);
}

const photo = (color: string) => sharp({ create: { width: 60, height: 40, channels: 3, background: color } }).jpeg().toBuffer();

async function scan(target: "MEDIA" | "FILES", opts?: { allowMassRemoval: boolean }) {
  const id = await startScan(target, opts);
  await scanFinished();
  return prisma.scanRun.findUniqueOrThrow({ where: { id } });
}

function multipart(parts: { name: string; value: string | Buffer; fileName?: string }[]) {
  const boundary = "----test-boundary";
  const chunks: Buffer[] = [];
  for (const p of parts) {
    const extra = p.fileName ? `; filename="${p.fileName}"\r\nContent-Type: application/octet-stream` : "";
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${p.name}"${extra}\r\n\r\n`), Buffer.from(p.value), Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

let app: FastifyInstance;
let cookie: string;

beforeAll(async () => {
  app = await buildApp({ logger: false });
});
afterAll(async () => {
  await app.close();
  await emptyDir(config.mediaRoot);
  await emptyDir(config.filesRoot);
});
beforeEach(async () => {
  await resetDb();
  await emptyDir(config.mediaRoot);
  await emptyDir(config.filesRoot);
  cookie = await login(app, "admin", "test-admin-password-1");
});

const call = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });

describe("scans never lose the archive", () => {
  it("fails and keeps every record when a volume is empty or missing", async () => {
    await put(media("a.jpg"), await photo("red"));
    await put(file("a.txt"), "hello");
    await scan("MEDIA");
    await scan("FILES");

    await emptyDir(config.mediaRoot);
    const empty = await scan("MEDIA");
    expect(empty.status).toBe("FAILED");
    expect(empty.errors).toMatch(/NAS/);
    await fs.rm(config.filesRoot, { recursive: true });
    expect((await scan("FILES")).status).toBe("FAILED");

    expect(await prisma.mediaItem.count()).toBe(1);
    expect(await prisma.fileDocument.count()).toBe(1);
  });

  it("won't remove most of the archive unless told to", async () => {
    for (let i = 0; i < 25; i++) await put(file(`d/${i}.txt`), `file ${i}`);
    await put(file("keep.txt"), "keep");
    await scan("FILES");
    await fs.rm(file("d"), { recursive: true });

    const refused = await scan("FILES");
    expect(refused.status).toBe("FAILED");
    expect(JSON.parse(refused.errors!)[0].code).toBe("MASS_REMOVAL");
    expect(await prisma.fileDocument.count()).toBe(26);

    expect(await scan("FILES", { allowMassRemoval: true })).toMatchObject({ status: "SUCCEEDED", filesRemoved: 25 });
    expect(await prisma.fileDocument.count()).toBe(1);
  });

  it("still removes a single deleted file", async () => {
    await put(media("a.jpg"), await photo("red"));
    await put(media("b.jpg"), await photo("blue"));
    await scan("MEDIA");
    await fs.rm(media("a.jpg"));
    expect((await scan("MEDIA")).filesRemoved).toBe(1);
  });

  it("follows a file moved on the NAS instead of starting it again", async () => {
    await put(media("old/a.jpg"), await photo("red"));
    await put(file("old/spec.txt"), "the spec");
    await scan("MEDIA");
    await scan("FILES");
    const item = await prisma.mediaItem.findFirstOrThrow();
    const doc = await prisma.fileDocument.findFirstOrThrow();
    await call("PATCH", `/api/media/${item.id}`, { tagNames: ["pump"], needsReview: false });
    await prisma.drawing.create({ data: { title: "Spec", fileId: doc.id } });

    await fs.rename(media("old"), media("new"));
    await fs.rename(file("old"), file("new"));
    await scan("MEDIA");
    await scan("FILES");

    const moved = await prisma.mediaItem.findMany({ include: { tags: true } });
    expect(moved).toHaveLength(1);
    expect(moved[0]).toMatchObject({ id: item.id, relPath: "new/a.jpg", needsReview: false });
    expect(moved[0].tags).toHaveLength(1);
    expect(await prisma.drawing.findFirst()).toMatchObject({ fileId: doc.id });
    expect(await prisma.fileDocument.findFirst()).toMatchObject({ relPath: "new/spec.txt" });
  });

  it("keeps the review when only the file's date changes", async () => {
    const asset = await prisma.asset.create({ data: { name: "Folder" } });
    await put(media("Folder/a.jpg"), await photo("red"));
    await scan("MEDIA");
    const item = await prisma.mediaItem.findFirstOrThrow();
    expect(item.assetId).toBe(asset.id);
    await call("PATCH", `/api/media/${item.id}`, { assetId: null, needsReview: false });
    await fs.utimes(media("Folder/a.jpg"), new Date(), new Date(Date.now() + 5000));
    await scan("MEDIA");
    expect(await prisma.mediaItem.findFirst()).toMatchObject({ assetId: null, needsReview: false });
  });

  it("runs one scan at a time, and clears one cut off by a restart", async () => {
    // Called in the same tick, so the first can't have finished before the others ask.
    const results = await Promise.allSettled([startScan("FILES"), startScan("FILES"), startScan("MEDIA")]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected", "rejected"]);
    await scanFinished();
    await prisma.scanRun.create({ data: { target: "MEDIA", status: "RUNNING" } });
    expect(await failInterruptedScans()).toBe(1);
    expect((await call("POST", "/api/scan", { target: "NOPE" })).statusCode).toBe(400);
  });

  it("gives same-named photos separate thumbnails, and repairs ones that were shared", async () => {
    await put(media("IMG_1.jpg"), await photo("red"));
    await put(media("IMG_1.png"), await photo("blue"));
    await scan("MEDIA");
    const thumbs = async () => (await prisma.mediaItem.findMany()).map((m) => m.thumbnailPath);
    expect(new Set(await thumbs()).size).toBe(2);
    await prisma.mediaItem.updateMany({ data: { thumbnailPath: "IMG_1.jpg" } });
    await scan("MEDIA");
    const after = await thumbs();
    expect(new Set(after).size).toBe(2);
    expect(after).not.toContain("IMG_1.jpg");
  });

  it("remakes a thumbnail whose file has gone, and leaves the others alone", async () => {
    await put(media("lost.jpg"), await photo("red"));
    await put(media("kept.jpg"), await photo("blue"));
    await scan("MEDIA");
    const thumb = async (relPath: string) => (await prisma.mediaItem.findUniqueOrThrow({ where: { relPath } })).thumbnailPath!;
    const [lost, kept] = [await thumb("lost.jpg"), await thumb("kept.jpg")];
    await fs.rm(path.join(config.thumbnailDir, lost));
    await scan("MEDIA");
    const remade = await thumb("lost.jpg");
    // A new name, so browsers and synced devices fetch it instead of keeping the gap.
    expect(remade).not.toBe(lost);
    expect((await fs.stat(path.join(config.thumbnailDir, remade))).size).toBeGreaterThan(0);
    expect(await thumb("kept.jpg")).toBe(kept);
  });
});

describe("uploads", () => {
  // Bigger than the parser's internal buffer: these used to wait for ever.
  const padded = async (color: string) => Buffer.concat([await photo(color), Buffer.alloc(3 * 1024 * 1024)]);

  it("takes a full-size photo, with fields after the file", async () => {
    const asset = await prisma.asset.create({ data: { name: "PS1" } });
    const form = multipart([{ name: "file", value: await padded("red"), fileName: "p.jpg" }, { name: "assetId", value: asset.id }]);
    const res = await app.inject({ method: "POST", url: "/api/upload", ...form, headers: { ...form.headers, cookie } });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ assetId: asset.id, needsReview: false, width: 60 });
    expect(await fs.readdir(media(".incoming"))).toEqual([]);
  });

  it("refuses bad input and leaves nothing behind", async () => {
    const send = async (parts: Parameters<typeof multipart>[0]) => {
      const form = multipart(parts);
      return (await app.inject({ method: "POST", url: "/api/upload", ...form, headers: { ...form.headers, cookie } })).statusCode;
    };
    const p = { name: "file", value: await padded("red"), fileName: "p.jpg" };
    expect(await send([p, { name: "latitude", value: "abc" }])).toBe(400);
    expect(await send([p, { name: "assetId", value: "nope" }])).toBe(400);
    expect(await send([{ ...p, fileName: "p.exe" }])).toBe(400);
    expect(await send([{ name: "assetId", value: "x" }])).toBe(400);
    expect(await prisma.mediaItem.count()).toBe(0);
    expect(await fs.readdir(media(".incoming"))).toEqual([]);
  });

  it("treats a resent ingest photo as the same one, and replaces a changed one without a leftover file", async () => {
    const key = (await call("POST", "/api/api-keys", { label: "APD", scopes: ["write"] })).json().key;
    const send = async (value: Buffer) => {
      const form = multipart([
        { name: "projectName", value: "P1" },
        { name: "externalId", value: "e1" },
        { name: "file", value, fileName: "s.jpg" },
      ]);
      const res = await app.inject({ method: "POST", url: "/api/external/site-visit-photos", ...form, headers: { ...form.headers, "x-api-key": key } });
      expect(res.statusCode).toBe(201);
      return res.json();
    };
    const first = await send(await padded("red"));
    expect((await send(await padded("red"))).relPath).toBe(first.relPath);
    const changed = await send(await padded("blue"));
    expect(changed.id).toBe(first.id);
    expect(await fs.readdir(media("APD Imports/P1"))).toEqual([changed.fileName]);
  });
});

describe("files over 2 GB", () => {
  it("are stored, totalled and listed", async () => {
    const size = 3 * 1024 ** 3;
    await prisma.mediaItem.create({ data: { relPath: "big.mp4", fileName: "big.mp4", kind: "VIDEO", fileSize: size, modifiedAt: new Date() } });
    expect((await call("GET", "/api/media")).json().items[0].fileSize).toBe(size);
    expect((await call("GET", "/api/stats/storage")).json().totalMediaBytes).toBe(size);
  });
});

describe("trash", () => {
  it("keeps the record when the volume is offline", async () => {
    await put(media("a.jpg"), await photo("red"));
    await scan("MEDIA");
    const { id } = await prisma.mediaItem.findFirstOrThrow();
    await call("DELETE", `/api/media/${id}`);
    await emptyDir(config.mediaRoot);
    const res = await call("DELETE", `/api/trash/media/${id}`);
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toMatch(/offline/);
    expect((await call("DELETE", "/api/trash")).json()).toMatchObject({ mediaPurged: 0, failed: 1 });
    expect(await prisma.mediaItem.count()).toBe(1);
  });
});

describe("bad requests are refused, not crashes", () => {
  it("answers 4xx with a readable message and no internals", async () => {
    const item = await prisma.mediaItem.create({ data: { relPath: "a.jpg", fileName: "a.jpg", kind: "PHOTO", fileSize: 1, modifiedAt: new Date() } });
    const cases: [Parameters<typeof call>, number][] = [
      [["PATCH", `/api/media/${item.id}`, { assetId: "nope" }], 400],
      [["POST", "/api/media/bulk-assign", { ids: [item.id], assetId: "nope" }], 400],
      [["POST", "/api/media/bulk-assign", { ids: [item.id] }], 400],
      [["POST", "/api/media/bulk-delete", { ids: "abc" }], 400],
      [["POST", "/api/asset-types", { id: "x", foo: 1 }], 400],
      [["POST", "/api/api-keys", { label: "x", scopes: ["admin"] }], 400],
      [["POST", "/api/users", { username: 5, password: "longenough" }], 400],
      [["POST", "/api/auth/login", { username: { a: 1 }, password: "x" }], 400],
      [["GET", `/api/media/${item.id}/original`], 404],
      [["POST", `/api/media/${item.id}/rename`, { name: "b" }], 404],
    ];
    for (const [args, status] of cases) {
      const res = await call(...args);
      expect([args[1], res.statusCode]).toEqual([args[1], status]);
      expect(res.body).not.toMatch(/prisma|\/home\/|node_modules/i);
    }
    expect((await call("PATCH", `/api/media/${item.id}`)).statusCode).toBe(200);
    for (const url of ["/api/media?page=abc&pageSize=x", "/api/files?page=-1", "/api/audit-log?page=x", "/api/stats/activity?days=x&tzOffset=1e30"]) {
      expect((await call("GET", url)).statusCode).toBe(200);
    }
  });

  it("drops blank and repeated tags", async () => {
    const item = await prisma.mediaItem.create({ data: { relPath: "a.jpg", fileName: "a.jpg", kind: "PHOTO", fileSize: 1, modifiedAt: new Date() } });
    const res = await call("PATCH", `/api/media/${item.id}`, { tagNames: ["pump", " pump ", "", " "] });
    expect(res.json().tags).toHaveLength(1);
  });

  it("won't restart 2FA setup while it's on", async () => {
    await prisma.user.updateMany({ data: { totpEnabled: true, totpSecret: "ABC" } });
    expect((await call("POST", "/api/auth/2fa/setup")).statusCode).toBe(400);
    expect(await prisma.user.findFirst()).toMatchObject({ totpEnabled: true, totpSecret: "ABC" });
  });

  it("imports good CSV rows around bad coordinates and parent loops", async () => {
    const form = multipart([{ name: "file", value: "name,lat,lon,parent\nA,abc,1,B\nB,1,1,A\n", fileName: "a.csv" }]);
    const res = await app.inject({ method: "POST", url: "/api/assets/import.csv", ...form, headers: { ...form.headers, cookie } });
    expect(res.json()).toMatchObject({ created: 2 });
    expect(res.json().warnings).toHaveLength(2);
    expect(await prisma.asset.count({ where: { parentId: { not: null } } })).toBe(1);
  });

  it("swaps the root when it becomes a revision of its own revision", async () => {
    const make = (n: string) => prisma.fileDocument.create({ data: { relPath: n, fileName: n, fileSize: 1, modifiedAt: new Date() } });
    const [a, b, c] = [await make("a"), await make("b"), await make("c")];
    await call("POST", `/api/files/${b.id}/link-revision`, { rootId: a.id });
    await call("POST", `/api/files/${c.id}/link-revision`, { rootId: a.id });
    await call("POST", `/api/files/${a.id}/link-revision`, { rootId: b.id });
    const rows = await prisma.fileDocument.findMany({ orderBy: { relPath: "asc" } });
    expect(rows.map((r) => r.revisionOfId)).toEqual([b.id, null, b.id]);
  });
});

describe("behind a proxy", () => {
  const ipOf = async (remoteAddress: string, forwardedFor: string) => {
    await app.inject({
      method: "POST",
      url: "/api/auth/login",
      remoteAddress,
      headers: { "x-forwarded-for": forwardedFor },
      payload: { username: "nobody", password: "x" },
    });
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { action: "auth.login-failed" }, orderBy: { createdAt: "desc" } });
    await prisma.auditLog.deleteMany();
    return JSON.parse(entry.detail!).ip;
  };

  it("logs and limits by the visitor's address, not nginx's or a made-up one", async () => {
    expect(await ipOf("172.18.0.3", "203.0.113.7")).toBe("203.0.113.7");
    expect(await ipOf("::ffff:172.18.0.3", "6.6.6.6, 203.0.113.7")).toBe("203.0.113.7");
    expect(await ipOf("198.51.100.9", "6.6.6.6")).toBe("198.51.100.9");
  });

  it("follows TRUST_PROXY_HOPS", () => {
    const two = trustProxyHops(2);
    expect([two("10.0.0.2", 0), two("198.51.100.1", 1), two("10.0.0.3", 2)]).toEqual([true, true, false]);
    expect(trustProxyHops(0)("10.0.0.2", 0)).toBe(false);
  });
});

describe("helpers", () => {
  it("reads byte ranges the way players send them", () => {
    expect(parseRange("bytes=0-99", 500)).toEqual({ start: 0, end: 99 });
    expect(parseRange("bytes=100-99999", 500)).toEqual({ start: 100, end: 499 });
    expect(parseRange("bytes=-50", 500)).toEqual({ start: 450, end: 499 });
    expect(parseRange("bytes=500-", 500)).toBe("invalid");
    expect(parseRange(undefined, 500)).toBeNull();
  });

  it("uses the camera's own UTC offset", () => {
    const wallClock = new Date(2026, 6, 1, 14, 0, 0);
    expect(applyExifOffset(wallClock, "+10:00")!.toISOString()).toBe("2026-07-01T04:00:00.000Z");
    expect(applyExifOffset(wallClock, undefined)).toBe(wallClock);
  });

  it("includes the last day of a date range", () => {
    expect(rangeEnd("2026-07-01").getTime()).toBeGreaterThan(new Date(2026, 6, 1, 23, 0).getTime());
  });

  it("finds the nearest city by distance", () => {
    expect(nearestCity(-36.13, 144.75)).toMatchObject({ country: "Australia" });
    expect(nearestCity(-45, -120)).toBeNull();
  });
});
