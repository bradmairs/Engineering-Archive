import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { config } from "../src/config.js";
import { prisma } from "../src/db.js";
import { createUser, login, resetDb } from "./helpers.js";
import { makePdf } from "./pdfFixture.js";

let app: FastifyInstance;
let cookie: string;
const emptyDir = async (dir: string) => {
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
};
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

const call = (method: "GET" | "POST" | "DELETE", url: string, payload?: object, as = cookie) =>
  app.inject({ method, url, headers: { cookie: as }, ...(payload ? { payload } : {}) });
const send = (id: string, offset: number, payload: Buffer, as = cookie) =>
  app.inject({ method: "PATCH", url: `/api/uploads/${id}`, headers: { cookie: as, "content-type": "application/octet-stream", "upload-offset": String(offset) }, payload });
const start = async (body: object) => (await call("POST", "/api/uploads", body)).json().id as string;

async function photo() {
  const jpg = await sharp({ create: { width: 60, height: 40, channels: 3, background: "red" } }).jpeg().toBuffer();
  return Buffer.concat([jpg, Buffer.alloc(100_000)]);
}

describe("resumable uploads", () => {
  it("resumes after a break and files the photo with its details", async () => {
    const asset = await prisma.asset.create({ data: { name: "PS1" } });
    const buf = await photo();
    const id = await start({ kind: "media", fileName: "p.jpg", size: buf.length, fields: { assetId: asset.id, latitude: -27.5, longitude: 153, takenAt: "2026-05-01T01:02:03Z" } });
    expect((await send(id, 0, buf.subarray(0, 40_000))).json().offset).toBe(40_000);
    expect((await send(id, 0, buf.subarray(0, 40_000))).statusCode).toBe(409); // a repeated piece isn't added twice
    expect((await call("POST", `/api/uploads/${id}/finish`)).statusCode).toBe(409);
    expect((await call("GET", `/api/uploads/${id}`)).json()).toMatchObject({ offset: 40_000, size: buf.length });
    await send(id, 40_000, buf.subarray(40_000));
    const item = (await call("POST", `/api/uploads/${id}/finish`)).json();
    expect(item).toMatchObject({ assetId: asset.id, needsReview: false, gpsLat: -27.5, capturedAt: "2026-05-01T01:02:03.000Z" });
    expect((await fs.readFile(path.join(config.mediaRoot, item.relPath))).equals(buf)).toBe(true);
    expect(await fs.readdir(path.join(config.mediaRoot, ".incoming"))).toEqual([]);

    // The first answer got lost: asking again gives the same item, not a second one.
    expect((await call("POST", `/api/uploads/${id}/finish`)).json().id).toBe(item.id);
    expect(await prisma.mediaItem.count()).toBe(1);
  });

  it("recognises a photo sent again from scratch by its client id", async () => {
    const buf = await photo();
    for (let i = 0; i < 2; i++) {
      const id = await start({ kind: "media", fileName: "p.jpg", size: buf.length, fields: { clientId: "abc" } });
      await send(id, 0, buf);
      expect((await call("POST", `/api/uploads/${id}/finish`)).statusCode).toBe(200);
    }
    expect(await prisma.mediaItem.count()).toBe(1);
    expect(await fs.readdir(path.join(config.mediaRoot, ".incoming"))).toEqual([]);
  });

  it("takes files, never overwriting, and drawing sets", async () => {
    for (const expected of ["Specs/a.txt", "Specs/a-2.txt"]) {
      const id = await start({ kind: "file", fileName: "a.txt", size: 5, fields: { folder: "Specs", category: "spec" } });
      await send(id, 0, Buffer.from("hello"));
      expect((await call("POST", `/api/uploads/${id}/finish`)).json()).toMatchObject({ relPath: expected, category: "spec" });
    }
    const buf = makePdf([["DRAWING NO: A-1"], ["DRAWING NO: A-2"]]);
    const id = await start({ kind: "drawing-set", fileName: "set.pdf", size: buf.length });
    await send(id, 0, buf);
    const set = (await call("POST", `/api/uploads/${id}/finish`)).json();
    expect(set.status).toBe("processing");
    for (let i = 0; i < 100 && (await prisma.drawingSet.findUnique({ where: { id: set.id } }))?.status === "processing"; i++) await new Promise((r) => setTimeout(r, 50));
    expect(await prisma.drawing.count({ where: { setId: set.id } })).toBe(2);
  });

  it("refuses what it can't take before anything is sent", async () => {
    const codes = [];
    for (const body of [
      { kind: "media", fileName: "a.exe", size: 1 },
      { kind: "file", fileName: "a.jpg", size: 1 },
      { kind: "drawing-set", fileName: "a.dwg", size: 1 },
      { kind: "file", fileName: "a.txt", size: 1, fields: { folder: "../x" } },
      { kind: "nope", fileName: "a.txt", size: 1 },
      { kind: "file", fileName: "a.txt", size: -1 },
    ]) codes.push((await call("POST", "/api/uploads", body)).statusCode);
    expect(new Set(codes)).toEqual(new Set([400]));
    expect((await call("POST", "/api/uploads", { kind: "file", fileName: "a.bin", size: (config.uploadMaxMb + 1) * 1024 * 1024 })).statusCode).toBe(413);
  });

  it("rejects more data than stated, and other people's uploads", async () => {
    const id = await start({ kind: "file", fileName: "a.txt", size: 5 });
    expect((await send(id, 0, Buffer.from("hello world"))).statusCode).toBe(413);
    expect((await call("GET", `/api/uploads/${id}`)).json().offset).toBe(0);
    await createUser("other", "other-password", "admin");
    const other = await login(app, "other", "other-password");
    expect((await call("GET", `/api/uploads/${id}`, undefined, other)).statusCode).toBe(404);
    expect((await send(id, 0, Buffer.from("hello"), other)).statusCode).toBe(404);
    expect((await call("GET", "/api/uploads/..%2F..%2Fetc")).statusCode).toBe(404);
    await createUser("v", "viewer-password", "viewer");
    expect((await call("POST", "/api/uploads", { kind: "file", fileName: "a.txt", size: 1 }, await login(app, "v", "viewer-password"))).statusCode).toBe(403);
    expect((await call("DELETE", `/api/uploads/${id}`)).statusCode).toBe(204);
    expect(await fs.readdir(path.join(config.filesRoot, ".incoming"))).toEqual([]);
  });

  it("won't start while the volume is offline", async () => {
    await prisma.fileDocument.create({ data: { relPath: "x", fileName: "x", fileSize: 1, modifiedAt: new Date() } });
    expect((await call("POST", "/api/uploads", { kind: "file", fileName: "a.txt", size: 1 })).statusCode).toBe(503);
  });
});
