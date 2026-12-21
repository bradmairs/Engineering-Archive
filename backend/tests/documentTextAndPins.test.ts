import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { strToU8, zipSync } from "fflate";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { config } from "../src/config.js";
import { prisma } from "../src/db.js";
import { snippet } from "../src/services/documentText.js";
import { scanFinished, startScan } from "../src/services/scanner.js";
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
  await emptyDir(config.filesRoot);
});
beforeEach(async () => {
  await resetDb();
  await emptyDir(config.filesRoot);
  cookie = await login(app, "admin", "test-admin-password-1");
});
const call = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object, as = cookie) =>
  app.inject({ method, url, headers: { cookie: as }, ...(payload ? { payload } : {}) });
const put = (rel: string, data: Buffer | Uint8Array | string) => fs.writeFile(path.join(config.filesRoot, rel), data);
const scan = async () => {
  await startScan("FILES");
  await scanFinished();
};
const PDF = makePdf([["PUMP STATION GENERAL ARRANGEMENT"], ["Valve chamber detail with DN300 sluice valve"]]);

describe("text inside documents", () => {
  it("finds words in PDFs (any page), Word and text files, and shows them, with OCR off", async () => {
    await put("ga.pdf", PDF);
    await put("letter.docx", zipSync({ "word/document.xml": strToU8("<w:document><w:t>Please replace the</w:t><w:t>telemetry cabinet</w:t></w:document>") }));
    await put("notes.txt", "Penstock seized\nin the open position");
    await scan();
    const search = async (q: string) => (await call("GET", `/api/search?q=${encodeURIComponent(q)}`)).json();
    const pdf = await search("sluice valve");
    expect(pdf.files.map((f: { fileName: string }) => f.fileName)).toEqual(["ga.pdf"]);
    expect(pdf.files[0].textMatch).toMatch(/DN300 sluice valve/);
    expect((await search("telemetry cabinet")).files[0].fileName).toBe("letter.docx");
    expect((await search("seized in the open")).files[0].fileName).toBe("notes.txt"); // across a line break

    const file = await prisma.fileDocument.findFirstOrThrow({ where: { fileName: "ga.pdf" } });
    await prisma.drawing.create({ data: { title: "GA", fileId: file.id } });
    const { drawings } = await search("sluice valve");
    expect(drawings[0]).toMatchObject({ title: "GA" });
    expect(drawings[0].textMatch).toMatch(/sluice valve/);
    expect(drawings[0]).not.toHaveProperty("file");
  });

  it("reads files added before this existed, once, keeping any OCR text when they have none of their own", async () => {
    await put("a.pdf", PDF);
    await put("scan.pdf", makePdf([[""]]));
    await scan();
    await prisma.fileDocument.updateMany({ data: { ocrText: null, textCheckedAt: null, ocrRanAt: null } });
    await prisma.fileDocument.update({ where: { relPath: "scan.pdf" }, data: { ocrText: "read by OCR" } });
    await scan();
    const get = (relPath: string) => prisma.fileDocument.findUniqueOrThrow({ where: { relPath } });
    expect((await get("a.pdf")).ocrText).toMatch(/PUMP STATION/);
    expect((await get("a.pdf")).ocrRanAt).not.toBeNull(); // no need to OCR it later
    expect(await get("scan.pdf")).toMatchObject({ ocrText: "read by OCR", ocrRanAt: null });
    const { textCheckedAt } = await get("a.pdf");
    await scan();
    expect((await get("a.pdf")).textCheckedAt).toEqual(textCheckedAt);
  });

  it("trims a snippet around the match", () => {
    expect(snippet("x".repeat(100) + " the Valve is here " + "y".repeat(100), "valve", 10)).toMatch(/^….*Valve.*…$/);
    expect(snippet("nothing", "valve")).toBeNull();
  });
});

describe("pins on a drawing", () => {
  async function drawing() {
    await put("ga.pdf", PDF);
    await scan();
    const file = await prisma.fileDocument.findFirstOrThrow();
    return { file, drawing: await prisma.drawing.create({ data: { title: "GA", fileId: file.id } }) };
  }

  it("serves each page as a picture, and only real pages", async () => {
    const { drawing: d, file } = await drawing();
    const res = await call("GET", `/api/drawings/${d.id}/pages/2`);
    expect(res.statusCode).toBe(200);
    const meta = await sharp(res.rawPayload).metadata();
    expect(meta.format).toBe("jpeg");
    expect(Math.max(meta.width!, meta.height!)).toBe(3600);
    for (const p of ["0", "3", "x", "1.5"]) expect((await call("GET", `/api/drawings/${d.id}/pages/${p}`)).statusCode).toBe(404);
    // Purging the file clears its pictures.
    const cache = path.join(config.dataDir, "previews", "drawings");
    expect((await fs.readdir(cache)).some((n) => n.startsWith(file.id))).toBe(true);
    await call("DELETE", `/api/files/${file.id}`);
    expect((await call("GET", `/api/drawings/${d.id}/pages/1`)).statusCode).toBe(404);
    await put("other.txt", "x");
    await call("DELETE", `/api/trash/files/${file.id}`);
    expect((await fs.readdir(cache)).some((n) => n.startsWith(file.id))).toBe(false);
  });

  it("adds, moves, resolves, finds and deletes pins", async () => {
    const { drawing: d } = await drawing();
    const media = await prisma.mediaItem.create({ data: { relPath: "p.jpg", fileName: "p.jpg", kind: "PHOTO", fileSize: 1, modifiedAt: new Date() } });
    const res = await call("POST", `/api/drawings/${d.id}/pins`, { page: 2, x: 0.25, y: 0.5, text: "Flange corroded", mediaId: media.id });
    expect(res.statusCode).toBe(201);
    const pin = res.json();
    expect((await call("GET", `/api/drawings/${d.id}/pins`)).json()).toMatchObject({ pages: 2, pins: [{ page: 2, x: 0.25, createdBy: "admin", media: { fileName: "p.jpg" } }] });
    expect((await call("PATCH", `/api/drawing-pins/${pin.id}`, { x: 0.75, resolved: true })).json()).toMatchObject({ x: 0.75, y: 0.5, resolved: true, text: "Flange corroded" });
    expect((await call("GET", "/api/search?q=corroded")).json().drawings[0]).toMatchObject({ title: "GA", textMatch: "Flange corroded" });

    await call("DELETE", `/api/media/${media.id}`);
    expect((await call("GET", `/api/drawings/${d.id}/pins`)).json().pins[0].media).toBeNull();
    expect((await call("DELETE", `/api/drawing-pins/${pin.id}`)).statusCode).toBe(204);
    expect(await prisma.drawingPin.count()).toBe(0);
  });

  it("refuses spots off the page, empty pins, missing pages and viewers", async () => {
    const { drawing: d } = await drawing();
    const url = `/api/drawings/${d.id}/pins`;
    for (const body of [{ x: 1.2, y: 0, text: "a" }, { x: 0, text: "a" }, { x: 0, y: 0, text: " " }, { x: 0, y: 0, page: 9, text: "a" }, { x: 0, y: 0, mediaId: "nope" }]) {
      expect((await call("POST", url, body)).statusCode).toBe(400);
    }
    const pin = (await call("POST", url, { x: 0, y: 0, text: "a" })).json();
    expect((await call("PATCH", `/api/drawing-pins/${pin.id}`, { text: "" })).statusCode).toBe(400);
    await createUser("v", "viewer-password", "viewer");
    const viewer = await login(app, "v", "viewer-password");
    expect((await call("POST", url, { x: 0, y: 0, text: "a" }, viewer)).statusCode).toBe(403);
    expect((await call("GET", url, undefined, viewer)).statusCode).toBe(200);
  });
});
