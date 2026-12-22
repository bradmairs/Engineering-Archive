import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { config } from "../src/config.js";
import { prisma } from "../src/db.js";
import type { SyncKind, SyncRecord, SyncResult } from "../src/services/sync.js";
import { login, resetDb } from "./helpers.js";

let app: FastifyInstance;
let cookie: string;
let key: string;
const emptyDir = async (dir: string) => {
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
};
const newKey = async (...scopes: string[]) =>
  (await app.inject({ method: "POST", url: "/api/api-keys", headers: { cookie }, payload: { label: "My As-Built", scopes } })).json().key as string;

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
  key = await newKey("sync");
});

const get = (url: string, headers: Record<string, string> = {}) => app.inject({ method: "GET", url: `/api/sync/v1${url}`, headers: { "x-api-key": key, ...headers } });
const post = (url: string, payload: object) => app.inject({ method: "POST", url: `/api/sync/v1${url}`, headers: { "x-api-key": key }, payload });
const all = async () => (await get("/snapshot")).json().records as Record<SyncKind, SyncRecord[]>;
const find = async (kind: SyncKind, id: string) => (await all())[kind].find((r) => r.id === id);
const change = async (...changes: object[]) => (await post("/changes", { changes })).json().results as SyncResult[];
const save = async (kind: SyncKind, id: string, base: string | null, fields: object) => (await change({ op: "save", kind, id, base, fields }))[0];
const create = async (kind: SyncKind, fields: object, id = randomUUID().toUpperCase()) => {
  const r = await save(kind, id, null, fields);
  expect(r).toMatchObject({ status: "ok" });
  return r.record!;
};
const sha1 = (b: Buffer) => createHash("sha1").update(b).digest("hex");
const web = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });

async function upload(kind: "media" | "file", fileName: string, bytes: Buffer, fields: object = {}, id = randomUUID().toUpperCase()) {
  const started = (await post("/uploads", { id, kind, fileName, size: bytes.length, sha1: sha1(bytes), fields })).json();
  if (started.status === "exists") return started as SyncResult;
  await app.inject({
    method: "PATCH",
    url: `/api/sync/v1/uploads/${started.upload.id}`,
    headers: { "x-api-key": key, "content-type": "application/octet-stream", "upload-offset": "0" },
    payload: bytes,
  });
  return (await post(`/uploads/${started.upload.id}/finish`, {})).json() as SyncResult;
}
const photo = (colour: string) => sharp({ create: { width: 60, height: 40, channels: 3, background: colour } }).jpeg().toBuffer();

describe("access", () => {
  it("needs a key with the sync scope, which read and write don't include", async () => {
    const weak = await newKey("read", "write");
    expect((await app.inject({ method: "GET", url: "/api/sync/v1/snapshot" })).statusCode).toBe(401);
    expect((await get("/snapshot", { "x-api-key": weak })).statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/api/sync/v1/snapshot", headers: { cookie } })).statusCode).toBe(401);
    expect((await get("/snapshot")).statusCode).toBe(200);
  });
  it("a sync key doesn't open the web app's own API", async () => {
    expect((await app.inject({ method: "GET", url: "/api/assets", headers: { "x-api-key": key } })).statusCode).toBe(401);
  });
  it("only makes keys with known scopes", async () => {
    expect((await web("POST", "/api/api-keys", { label: "x", scopes: ["admin"] })).statusCode).toBe(400);
  });
});

describe("snapshot", () => {
  it("names the archive the same way each time, and says when nothing changed", async () => {
    const first = await get("/snapshot");
    const etag = first.headers.etag as string;
    expect(first.json().archiveId).toMatch(/^[0-9a-f-]{36}$/);
    expect((await get("/snapshot", { "if-none-match": etag })).statusCode).toBe(304);
    await web("POST", "/api/assets", { name: "PS1" });
    const next = await get("/snapshot", { "if-none-match": etag });
    expect(next.statusCode).toBe(200);
    expect(next.json().archiveId).toBe(first.json().archiveId);
  });
  it("a rev moves when the record is edited, and not otherwise", async () => {
    const { id } = (await web("POST", "/api/assets", { name: "PS1" })).json();
    const before = (await find("assets", id))!;
    await web("PATCH", `/api/assets/${id}`, { name: "PS1" }); // saved with no change: updatedAt moves, the rev doesn't
    expect((await find("assets", id))!.rev).toBe(before.rev);
    await web("PATCH", `/api/assets/${id}`, { description: "Rising main" });
    expect((await find("assets", id))!.rev).not.toBe(before.rev);
  });
  it("leaves out what's in the trash, and links to it", async () => {
    const asset = await prisma.asset.create({ data: { name: "PS1", deletedAt: new Date() } });
    const child = await prisma.asset.create({ data: { name: "Pump 1", parentId: asset.id } });
    await prisma.inspection.create({ data: { assetId: asset.id, inspectedAt: new Date() } });
    const records = await all();
    expect(records.assets.map((a) => a.id)).toEqual([child.id]);
    expect(records.assets[0].data.parentId).toBeNull();
    expect(records.inspections).toEqual([]);
  });
});

describe("changes from the device", () => {
  it("creates every kind under the device's own ids, in one batch, visible in the web app", async () => {
    const [type, asset, set, drawing, inspection, pin, link] = Array.from({ length: 7 }, () => randomUUID().toUpperCase());
    const results = await change(
      { op: "save", kind: "assetTypes", id: type, base: null, fields: { label: "Pump Station", color: "#1d4ed8" } },
      { op: "save", kind: "assets", id: asset, base: null, fields: { name: " PS1 ", assetTypeId: type, lat: -27.5, lon: 153 } },
      { op: "save", kind: "drawingSets", id: set, base: null, fields: { name: "Civil" } },
      { op: "save", kind: "drawings", id: drawing, base: null, fields: { title: "Site plan", discipline: "Civil", setId: set, sheetNumber: 1, assetIds: [asset], assetTypeIds: [type], fileId: null } },
      { op: "save", kind: "inspections", id: inspection, base: null, fields: { assetId: asset, inspectedAt: "2026-05-01T00:00:00Z", condition: 2, notes: "Fine" } },
      { op: "save", kind: "pins", id: pin, base: null, fields: { drawingId: drawing, x: 0.5, y: 0.25, text: "Check valve", createdAt: "2026-05-02T00:00:00Z" } },
      { op: "save", kind: "noteLinks", id: link, base: null, fields: { assetId: asset, url: "obsidian://open?vault=V&file=PS1" } },
    );
    expect(results.map((r) => r.status)).toEqual(Array(7).fill("ok"));
    // Answers are how it was stored, tidied and all.
    expect(results[1].record!.data.name).toBe("PS1");
    expect(results[3].record!.data).toMatchObject({ discipline: "civil", setId: set, assetIds: [asset] });
    expect(results[6].record!.data.label).toBe("PS1");
    const seen = (await web("GET", `/api/assets/${asset}`)).json();
    expect(seen).toMatchObject({ name: "PS1", lastInspectedAt: "2026-05-01T00:00:00.000Z", assetType: { key: "pump-station" } });
    expect((await web("GET", `/api/drawing-sets/${set}`)).json()).toMatchObject({ status: "ready", sheetCount: 1 });
    expect(await prisma.drawingPin.findUnique({ where: { id: pin } })).toMatchObject({ createdBy: "My As-Built", createdAt: new Date("2026-05-02T00:00:00Z") });
    const records = await all();
    for (const r of results) expect(records[r.kind as SyncKind].find((x) => x.id === r.id)?.rev).toBe(r.record!.rev);
    expect(await prisma.auditLog.count({ where: { username: "My As-Built" } })).toBe(7);
  });

  it("changes only the fields sent", async () => {
    const a = await create("assets", { name: "PS1", description: "Old", lat: 1, lon: 2 });
    const r = await save("assets", a.id, a.rev, { description: "New" });
    expect(r.record!.data).toMatchObject({ name: "PS1", description: "New", lat: 1, lon: 2 });
  });

  it("never overwrites an edit made here since: it answers with how things are now", async () => {
    const a = await create("assets", { name: "PS1" });
    await web("PATCH", `/api/assets/${a.id}`, { name: "Pump Station 1" });
    const r = await save("assets", a.id, a.rev, { name: "PS-01" });
    expect(r).toMatchObject({ status: "conflict", record: { data: { name: "Pump Station 1" } } });
    expect((await change({ op: "delete", kind: "assets", id: a.id, base: a.rev }))[0].status).toBe("conflict");
    expect((await save("assets", a.id, r.record!.rev, { name: "PS-01" })).status).toBe("ok"); // having seen it
  });

  it("sending a new record twice (the answer got lost) doesn't make two", async () => {
    const a = await create("assets", { name: "PS1" });
    expect(await save("assets", a.id, null, { name: "PS1" })).toMatchObject({ status: "conflict", record: { rev: a.rev } });
    expect(await prisma.asset.count()).toBe(1);
  });

  it("says when the same type or note link is already here under another id", async () => {
    const type = (await web("POST", "/api/asset-types", { label: "Pump Station" })).json();
    expect(await save("assetTypes", randomUUID(), null, { label: "pump station" })).toMatchObject({ status: "exists", record: { id: type.id } });
    const a = await create("assets", { name: "PS1" });
    const link = { assetId: a.id, url: "obsidian://open?file=PS1" };
    const first = await create("noteLinks", link);
    expect(await save("noteLinks", randomUUID(), null, link)).toMatchObject({ status: "exists", record: { id: first.id } });
  });

  it("an asset goes to the trash with its inspections, and comes back with them", async () => {
    const a = await create("assets", { name: "PS1" });
    const i = await create("inspections", { assetId: a.id, inspectedAt: "2026-05-01" });
    expect((await change({ op: "delete", kind: "assets", id: a.id, base: a.rev }))[0].status).toBe("ok");
    expect((await all()).inspections).toEqual([]);
    expect((await change({ op: "delete", kind: "inspections", id: i.id, base: i.rev }))[0].status).toBe("ok"); // hidden with it, not deleted
    expect((await save("assets", a.id, a.rev, { name: "PS2" })).status).toBe("gone");
    expect((await save("assets", a.id, null, { name: "PS2" })).status).toBe("ok");
    expect((await all()).inspections.map((x) => x.id)).toEqual([i.id]);
  });

  it("one bad change doesn't stop the rest", async () => {
    const good = randomUUID();
    const results = await change(
      { op: "save", kind: "assets", id: randomUUID(), base: null, fields: { name: "" } },
      { op: "save", kind: "assets", id: "../x", base: null, fields: { name: "x" } },
      { op: "save", kind: "users", id: randomUUID(), base: null, fields: {} },
      { op: "save", kind: "media", id: randomUUID(), base: null, fields: {} },
      { op: "save", kind: "assets", id: good, base: null, fields: { name: "PS2" } },
    );
    expect(results.map((r) => r.status)).toEqual(["error", "error", "error", "error", "ok"]);
    expect(results[0].error).toContain("name can't be empty");
  });

  it("refuses to delete a lot at once", async () => {
    const changes = Array.from({ length: 26 }, () => ({ op: "delete", kind: "assets", id: randomUUID(), base: "x" }));
    expect((await post("/changes", { changes })).statusCode).toBe(400);
  });

  it("two devices sending together: one wins and the other is told", async () => {
    const a = await create("assets", { name: "PS1" });
    const results = (await Promise.all(["A", "B"].map((name) => save("assets", a.id, a.rev, { name })))).map((r) => r.status);
    expect(results.sort()).toEqual(["conflict", "ok"]);
  });

  it("keeps a drawing's and an inspection's hidden links to things in the trash", async () => {
    const a = await create("assets", { name: "A" });
    const b = await create("assets", { name: "B" });
    const d = await create("drawings", { title: "Plan", assetIds: [a.id, b.id] });
    await web("DELETE", `/api/assets/${b.id}`);
    const now = (await find("drawings", d.id))!;
    expect(now.data.assetIds).toEqual([a.id]);
    await save("drawings", d.id, now.rev, { assetIds: [] });
    await prisma.asset.update({ where: { id: b.id }, data: { deletedAt: null } });
    expect((await find("drawings", d.id))!.data.assetIds).toEqual([b.id]);
  });

  it("deleting a drawing leaves its file, and the log keeps what it held", async () => {
    const d = await create("drawings", { title: "Plan" });
    await create("pins", { drawingId: d.id, x: 0, y: 1, text: "Leak" });
    expect((await change({ op: "delete", kind: "drawings", id: d.id, base: d.rev }))[0].status).toBe("ok");
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "drawing.delete" } });
    expect(JSON.parse(log.detail!)).toMatchObject({ was: { title: "Plan" }, with: [{ text: "Leak" }] });
  });
});

describe("photos and files", () => {
  it("sends a photo up under its own id, edits it, and brings it back down byte for byte", async () => {
    const a = await create("assets", { name: "PS1" });
    const bytes = await photo("red");
    const id = randomUUID().toUpperCase();
    const up = await upload("media", "IMG_1.jpg", bytes, { assetId: a.id, takenAt: "2026-05-01T01:02:03Z" }, id);
    expect(up).toMatchObject({ status: "ok", record: { id, data: { assetId: a.id, needsReview: false, capturedAt: "2026-05-01T01:02:03.000Z" }, info: { kind: "PHOTO", sha1: sha1(bytes) } } });
    expect((await get(`/media/${id}/original`)).rawPayload.equals(bytes)).toBe(true);
    expect((await get(`/media/${id}/thumbnail`)).headers["content-type"]).toBe("image/jpeg");

    const edited = await save("media", id, up.record!.rev, { fileName: "Wet well.jpg", tags: ["leak", "pump"], caption: "Wet well", gpsLat: -27.5, gpsLon: 153 });
    expect(edited.record!.data).toMatchObject({ fileName: "Wet well.jpg", tags: ["leak", "pump"], caption: "Wet well", gpsLat: -27.5, assetId: a.id });
    const row = await prisma.mediaItem.findUniqueOrThrow({ where: { id } });
    await expect(fs.access(path.join(config.mediaRoot, row.relPath))).resolves.toBeUndefined();
    expect((await save("media", id, edited.record!.rev, { gpsLat: null })).status).toBe("error"); // half a position
  });

  it("doesn't store the same bytes twice", async () => {
    const bytes = await photo("green");
    const first = await upload("media", "a.jpg", bytes);
    expect(await upload("media", "b.jpg", bytes)).toMatchObject({ status: "exists", record: { id: first.record!.id } });
    expect(await prisma.mediaItem.count()).toBe(1);
  });

  it("refuses bytes damaged on the way, and takes them again", async () => {
    const bytes = await photo("blue");
    const { upload: u } = (await post("/uploads", { id: randomUUID(), kind: "media", fileName: "a.jpg", size: bytes.length, sha1: "0".repeat(40) })).json();
    await app.inject({ method: "PATCH", url: `/api/sync/v1/uploads/${u.id}`, headers: { "x-api-key": key, "content-type": "application/octet-stream", "upload-offset": "0" }, payload: bytes });
    expect((await post(`/uploads/${u.id}/finish`, {})).statusCode).toBe(409);
    expect((await get(`/uploads/${u.id}`)).json().offset).toBe(0);
    expect(await prisma.mediaItem.count()).toBe(0);
  });

  it("deletes to the trash; deleted here reads as gone, and sending it without a base restores it", async () => {
    const { record } = await upload("media", "a.jpg", await photo("red"));
    expect((await change({ op: "delete", kind: "media", id: record!.id, base: record!.rev }))[0].status).toBe("ok");
    expect((await web("GET", "/api/trash")).json().media).toHaveLength(1);
    expect((await get(`/media/${record!.id}/original`)).statusCode).toBe(404);
    expect((await save("media", record!.id, record!.rev, { caption: "x" })).status).toBe("gone");
    expect((await save("media", record!.id, null, { caption: "x" })).record!.data.caption).toBe("x");
    expect((await change({ op: "delete", kind: "media", id: "no-such-thing", base: "x" }))[0].status).toBe("ok"); // already so
  });

  it("files: uploads, moves, renames, links a revision, and shares the text inside", async () => {
    const one = (await upload("file", "report.txt", Buffer.from("Chlorine residual at the reservoir"), { folder: "Reports" })).record!;
    const two = (await upload("file", "report v2.txt", Buffer.from("Second issue of the report"))).record!;
    expect(one).toMatchObject({ data: { fileName: "report.txt", folder: "Reports" }, info: { hasText: true } });
    expect((await get(`/files/${one.id}/text`)).json().text).toContain("Chlorine residual");
    expect((await get(`/files/${one.id}/content`)).body).toBe("Chlorine residual at the reservoir");

    const moved = await save("files", two.id, two.rev, { fileName: "Report B.txt", folder: "Reports/2026", category: "Report", revisionOfId: one.id, revisionLabel: "B", needsReview: false });
    expect(moved.record!.data).toMatchObject({ fileName: "Report B.txt", folder: "Reports/2026", category: "report", revisionOfId: one.id, revisionLabel: "B", needsReview: false });
    expect(await fs.readFile(path.join(config.filesRoot, "Reports/2026/Report B.txt"), "utf8")).toBe("Second issue of the report");
    expect((await save("files", two.id, moved.record!.rev, { folder: "../../etc" })).status).toBe("error");
    expect((await save("files", two.id, moved.record!.rev, { revisionOfId: null })).record!.data.revisionOfId).toBeNull();
  });

  it("an inspection's photos have to be that asset's", async () => {
    const a = await create("assets", { name: "PS1" });
    const mine = (await upload("media", "a.jpg", await photo("red"), { assetId: a.id })).record!;
    const other = (await upload("media", "b.jpg", await photo("blue"))).record!;
    const i = await create("inspections", { assetId: a.id, inspectedAt: "2026-05-01", mediaIds: [mine.id] });
    expect(i.data.mediaIds).toEqual([mine.id]);
    expect((await save("inspections", i.id, i.rev, { mediaIds: [other.id] })).status).toBe("error");
    expect((await change({ op: "delete", kind: "inspections", id: i.id, base: i.rev }))[0].status).toBe("ok");
    expect((await find("assets", a.id))!.info.lastInspectedAt).toBeNull();
  });
});
