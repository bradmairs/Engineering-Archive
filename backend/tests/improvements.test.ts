import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { config } from "../src/config.js";
import { prisma } from "../src/db.js";
import { decodeDib } from "../src/utils/dib.js";
import { scoreText, searchTerms, snippet } from "../src/utils/searchText.js";
import { createUser, login, multipart, resetDb } from "./helpers.js";

let app: FastifyInstance;
let admin: string;

beforeAll(async () => {
  app = await buildApp({ logger: false });
});
afterAll(async () => {
  await app.close();
});
beforeEach(async () => {
  await resetDb();
  admin = await login(app, "admin", "test-admin-password-1");
});

const inject = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: unknown, cookie = admin) =>
  app.inject({ method, url, headers: { cookie }, ...(payload !== undefined ? { payload: payload as object } : {}) });

describe("asset create/update validation", () => {
  it("returns 400 (not 500) for a missing name or an empty body", async () => {
    expect((await inject("POST", "/api/assets", {})).statusCode).toBe(400);
    const noBody = await app.inject({ method: "POST", url: "/api/assets", headers: { cookie: admin } });
    expect(noBody.statusCode).toBe(400);
    expect((await inject("POST", "/api/assets", { name: "  " })).json().error).toMatch(/name/);
  });

  it("rejects bad coordinates and ignores unknown fields", async () => {
    expect((await inject("POST", "/api/assets", { name: "A", lat: 120 })).statusCode).toBe(400);
    const ok = await inject("POST", "/api/assets", { name: " Pump 1 ", lat: -37.8, id: "forced-id", deletedAt: "2020-01-01" });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().name).toBe("Pump 1");
    expect(ok.json().id).not.toBe("forced-id");
    expect(ok.json().deletedAt).toBeNull();
  });
});

describe("file revisions", () => {
  it("refuses to link a root document to its own revision", async () => {
    const root = await prisma.fileDocument.create({ data: { relPath: "a.pdf", fileName: "a.pdf", fileSize: 1, modifiedAt: new Date() } });
    const rev = await prisma.fileDocument.create({
      data: { relPath: "b.pdf", fileName: "b.pdf", fileSize: 1, modifiedAt: new Date(), revisionOfId: root.id },
    });
    const res = await inject("POST", `/api/files/${root.id}/link-revision`, { rootId: rev.id });
    expect(res.statusCode).toBe(400);
    const after = await prisma.fileDocument.findUniqueOrThrow({ where: { id: root.id } });
    expect(after.revisionOfId).toBeNull();
  });
});

describe("files go to Trash", () => {
  it("hides a deleted file everywhere, then restores or purges it", async () => {
    const abs = path.join(config.filesRoot, "trash-me.txt");
    fs.writeFileSync(abs, "hello");
    const doc = await prisma.fileDocument.create({ data: { relPath: "trash-me.txt", fileName: "trash-me.txt", fileSize: 5, modifiedAt: new Date() } });

    expect((await inject("DELETE", `/api/files/${doc.id}`)).statusCode).toBe(204);
    expect(fs.existsSync(abs)).toBe(true); // still on disk
    expect((await inject("GET", "/api/files")).json().total).toBe(0);
    expect((await inject("GET", `/api/files/${doc.id}/download`)).statusCode).toBe(404);
    expect((await inject("GET", "/api/stats")).json().totalFiles).toBe(0);
    expect((await inject("GET", "/api/trash")).json().files).toHaveLength(1);

    expect((await inject("POST", `/api/trash/files/${doc.id}/restore`)).statusCode).toBe(204);
    expect((await inject("GET", "/api/files")).json().total).toBe(1);

    await inject("DELETE", `/api/files/${doc.id}`);
    expect((await inject("DELETE", `/api/trash/files/${doc.id}`)).statusCode).toBe(204);
    expect(fs.existsSync(abs)).toBe(false);
    expect(await prisma.fileDocument.count()).toBe(0);
  });

  it("empties trashed files with Delete all", async () => {
    const abs = path.join(config.filesRoot, "bulk.txt");
    fs.writeFileSync(abs, "x");
    await prisma.fileDocument.create({ data: { relPath: "bulk.txt", fileName: "bulk.txt", fileSize: 1, modifiedAt: new Date(), deletedAt: new Date() } });
    const res = await inject("DELETE", "/api/trash");
    expect(res.json()).toMatchObject({ filesPurged: 1, failed: 0 });
    expect(fs.existsSync(abs)).toBe(false);
  });
});

describe("defects", () => {
  it("logs from a photo (inheriting asset + location), tracks status and appears on the timeline", async () => {
    const asset = await prisma.asset.create({ data: { name: "Culvert 12" } });
    const media = await prisma.mediaItem.create({
      data: { relPath: "p.jpg", fileName: "p.jpg", kind: "PHOTO", fileSize: 1, modifiedAt: new Date(), assetId: asset.id, gpsLat: -37, gpsLon: 145 },
    });

    const created = await inject("POST", "/api/defects", { title: "Cracked headwall", severity: "high", mediaItemId: media.id });
    expect(created.statusCode).toBe(201);
    const d = created.json();
    expect(d).toMatchObject({ assetId: asset.id, lat: -37, lon: 145, status: "open", severity: "high" });

    expect((await inject("POST", "/api/defects", { title: "x", severity: "extreme" })).statusCode).toBe(400);

    const fixed = await inject("PATCH", `/api/defects/${d.id}`, { status: "fixed" });
    expect(fixed.json().resolvedAt).not.toBeNull();
    const reopened = await inject("PATCH", `/api/defects/${d.id}`, { status: "open" });
    expect(reopened.json().resolvedAt).toBeNull();

    expect((await inject("GET", `/api/defects?status=open`)).json()).toHaveLength(1);
    const timeline = (await inject("GET", `/api/assets/${asset.id}/timeline`)).json();
    const types = timeline.events.map((e: { type: string }) => e.type);
    expect(types).toContain("photo");
    expect(types).toContain("defect");
  });

  it("is read-only for viewers", async () => {
    await createUser("viewer1", "viewer-password-1", "viewer");
    const viewer = await login(app, "viewer1", "viewer-password-1");
    expect((await inject("GET", "/api/defects", undefined, viewer)).statusCode).toBe(200);
    expect((await inject("POST", "/api/defects", { title: "x" }, viewer)).statusCode).toBe(403);
  });
});

describe("standards text search", () => {
  it("finds pages containing every term, with highlighted snippets", async () => {
    const profile = await prisma.standardsProfile.create({ data: { slug: "idm", name: "IDM" } });
    const doc = await prisma.standardsDocument.create({
      data: { profileId: profile.id, filename: "IDM.pdf", storagePath: "x/IDM.pdf", fileSize: 1, textExtractedAt: new Date(), pageCount: 3 },
    });
    await prisma.standardsDocumentPage.createMany({
      data: [
        { documentId: doc.id, page: 1, text: "Introduction and scope." },
        { documentId: doc.id, page: 2, text: "The minimum cover for pipes under roads shall be 600 mm." },
        { documentId: doc.id, page: 3, text: "Minimum cover in nature strips is 450 mm." },
      ],
    });
    const res = (await inject("GET", "/api/standards/search?q=minimum%20cover%20roads")).json();
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toMatchObject({ page: 2, filename: "IDM.pdf" });
    expect(res.items[0].snippet).toContain("[[minimum]]");
  });
});

describe("ranked standards retrieval for questions", () => {
  it("ranks the page with the rare words and the phrase above pages with only common words", async () => {
    const { rankStandardsPages } = await import("../src/services/standardsSearch.js");
    const profile = await prisma.standardsProfile.create({ data: { slug: "mrwa", name: "MRWA" } });
    const doc = await prisma.standardsDocument.create({
      data: { profileId: profile.id, filename: "W-200.pdf", storagePath: "x/W.pdf", fileSize: 1, textExtractedAt: new Date() },
    });
    await prisma.standardsDocumentPage.createMany({
      data: [
        { documentId: doc.id, page: 1, text: "Water mains water services water meters water quality under roads." },
        { documentId: doc.id, page: 2, text: "Water main valves and hydrants." },
        { documentId: doc.id, page: 3, text: "Table 202-A trench dimensions: Minimum Cover (C) 750 mm under roads for water mains." },
      ],
    });
    const hits = await rankStandardsPages("What is the minimum cover for water mains under roads?", ["water", "main"]);
    expect(hits[0].page).toBe(3);
    expect(hits[0].snippet.toLowerCase()).toContain("[[minimum cover]]");
  });
});

describe("ask the archive (AI off: keyword fallback)", () => {
  it("searches photos, files and defects by the question's words", async () => {
    await prisma.mediaItem.create({
      data: { relPath: "v.jpg", fileName: "v.jpg", kind: "PHOTO", fileSize: 1, modifiedAt: new Date(), aiDescription: "Corroded gate valve in pit" },
    });
    await prisma.fileDocument.create({ data: { relPath: "f.pdf", fileName: "valve schedule.pdf", fileSize: 1, modifiedAt: new Date() } });
    const res = await inject("POST", "/api/ask", { question: "show me corroded valves" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.interpretation.usedAi).toBe(false);
    expect(body.media).toHaveLength(1);
    expect(body.files).toHaveLength(1);
    expect((await inject("POST", "/api/ask", { question: "x" })).statusCode).toBe(400);
  });
});

describe("phone upload", () => {
  it("accepts a large photo sent before the other fields, saves notes, and de-duplicates retries", async () => {
    const jpeg = await sharp({ create: { width: 900, height: 700, channels: 3, noise: { type: "gaussian", mean: 128, sigma: 60 } } })
      .jpeg({ quality: 95 })
      .toBuffer();
    expect(jpeg.length).toBeGreaterThan(100 * 1024); // bigger than the stream buffer that used to stall
    const body = () =>
      multipart([
        { name: "file", filename: "site.jpg", content: jpeg, type: "image/jpeg" },
        { name: "notes", value: "Scour at outlet" },
        { name: "clientUploadId", value: "offline-123" },
      ]);
    const b1 = body();
    const firstRes = await app.inject({ method: "POST", url: "/api/upload", headers: { cookie: admin, ...b1.headers }, payload: b1.payload });
    expect(firstRes.statusCode).toBe(201);
    expect(firstRes.json().notes).toBe("Scour at outlet");

    const b2 = body();
    const retry = await app.inject({ method: "POST", url: "/api/upload", headers: { cookie: admin, ...b2.headers }, payload: b2.payload });
    expect(retry.statusCode).toBe(200);
    expect(retry.json().id).toBe(firstRes.json().id);
    expect(await prisma.mediaItem.count()).toBe(1);
    expect(fs.existsSync(path.join(config.mediaRoot, "Mobile Uploads", ".incoming"))).toBe(true);
    expect(fs.readdirSync(path.join(config.mediaRoot, "Mobile Uploads", ".incoming"))).toHaveLength(0);
  });
});

describe("full backup", () => {
  it("returns a zip with the database and attachments", async () => {
    fs.mkdirSync(config.reportsDir, { recursive: true });
    fs.writeFileSync(path.join(config.reportsDir, "r.pdf"), "%PDF");
    const res = await inject("GET", "/api/backup?full=1");
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    const raw = res.rawPayload;
    expect(raw.subarray(0, 2).toString()).toBe("PK");
    expect(raw.includes(Buffer.from("archive.db"))).toBe(true);
    expect(raw.includes(Buffer.from("reports/r.pdf"))).toBe(true);
  });
});

describe("review notifications", () => {
  it("posts a digest to the webhook only for items that arrived since the last check", async () => {
    const received: { message: string; newMedia: number }[] = [];
    const server = http.createServer((req, res) => {
      let data = "";
      req.on("data", (c) => (data += c));
      req.on("end", () => {
        received.push(JSON.parse(data));
        res.end("ok");
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    const original = config.notifyWebhookUrl;
    config.notifyWebhookUrl = `http://127.0.0.1:${port}/hook`;
    try {
      const { sendReviewDigest } = await import("../src/services/notify.js");
      await prisma.mediaItem.create({ data: { relPath: "old.jpg", fileName: "old.jpg", kind: "PHOTO", fileSize: 1, modifiedAt: new Date() } });
      expect((await sendReviewDigest()).sent).toBe(false); // first run only records the time
      await new Promise((r) => setTimeout(r, 20));
      await prisma.mediaItem.create({ data: { relPath: "new.jpg", fileName: "new.jpg", kind: "PHOTO", fileSize: 1, modifiedAt: new Date() } });
      const second = await sendReviewDigest();
      expect(second).toMatchObject({ media: 1, sent: true });
      expect(received).toHaveLength(1);
      expect(received[0].newMedia).toBe(1);
      expect((await sendReviewDigest()).sent).toBe(false); // nothing new
    } finally {
      config.notifyWebhookUrl = original;
      server.close();
    }
  });
});

describe("helpers", () => {
  it("splits queries into terms, scores and snippets text", () => {
    expect(searchTerms('What is the "minimum cover" for roads?')).toEqual(["minimum cover", "roads"]);
    expect(scoreText("valve valve pipe", ["valve", "pipe"])).toBeGreaterThan(scoreText("valve", ["valve", "pipe"]));
    expect(snippet("aaa The Valve leaks bbb", ["valve"])).toContain("[[Valve]]");
  });

  it("decodes an 8-bit palette DIB (DWG/DXF previews)", () => {
    // 2x2, 8bpp, 2-colour palette, bottom-up rows padded to 4 bytes.
    const header = Buffer.alloc(40);
    header.writeUInt32LE(40, 0);
    header.writeInt32LE(2, 4);
    header.writeInt32LE(2, 8);
    header.writeUInt16LE(1, 12);
    header.writeUInt16LE(8, 14);
    header.writeUInt32LE(2, 32);
    const palette = Buffer.from([0, 0, 255, 0, 255, 0, 0, 0]); // index0 = red, index1 = blue (BGRA)
    const rows = Buffer.from([1, 1, 0, 0, 0, 0, 0, 0]); // bottom row blue, top row red
    const img = decodeDib(Buffer.concat([header, palette, rows]))!;
    expect(img).toMatchObject({ width: 2, height: 2 });
    expect([...img.rgb.subarray(0, 3)]).toEqual([255, 0, 0]); // top-left red
    expect([...img.rgb.subarray(6, 9)]).toEqual([0, 0, 255]); // bottom-left blue
  });
});
