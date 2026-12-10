import type { FastifyInstance } from "fastify";
import fs from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { config } from "../src/config.js";
import { prisma } from "../src/db.js";
import { cleanDrawingDetails, cleanSearchIntent, extractJsonObject } from "../src/services/aiDocuments.js";
import { generateApiKey, hashApiKey } from "../src/services/apiKeyAuth.js";
import { login, resetDb } from "./helpers.js";

describe("AI reply parsing", () => {
  it("pulls the JSON object out of chatty replies", () => {
    expect(extractJsonObject('Sure! ```json\n{"a": 1}\n```')).toEqual({ a: 1 });
    expect(extractJsonObject("no json here")).toBeNull();
    expect(extractJsonObject("[1,2]")).toBeNull();
  });

  it("keeps only well-formed drawing fields", () => {
    expect(
      cleanDrawingDetails({
        drawingNumber: " WS-104-M-001 ",
        title: "Wet well general arrangement",
        revision: "Rev. B",
        discipline: "Mechanical",
        status: "null",
        drawingDate: "2026-02-30",
        description: 42,
      }),
    ).toEqual({ drawingNumber: "WS-104-M-001", title: "Wet well general arrangement", revision: "B", discipline: "mechanical" });
  });

  it("keeps up to 4 distinct keywords and valid dates", () => {
    expect(cleanSearchIntent({ keywords: ["pump", "pump", "", "valve", "a", "b", "c"], from: "2026-03-01", to: "March" })).toEqual({
      keywords: ["pump", "valve", "a", "b"],
      from: "2026-03-01",
    });
  });
});

describe("Ollama features and SirisAI endpoints", () => {
  let app: FastifyInstance;
  let cookie: string;
  let ollama: http.Server;
  let prompts: string[] = [];
  let nextReply = "";
  const saved = { ...config };

  beforeAll(async () => {
    app = await buildApp({ logger: false });
    ollama = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        prompts.push(JSON.parse(body).prompt);
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ response: nextReply }));
      });
    });
    await new Promise<void>((resolve) => ollama.listen(0, "127.0.0.1", resolve));
  });

  afterAll(async () => {
    await app.close();
    await new Promise((resolve) => ollama.close(resolve));
  });

  beforeEach(async () => {
    await resetDb();
    await fs.rm(config.filesRoot, { recursive: true, force: true });
    await fs.mkdir(path.join(config.filesRoot, "docs"), { recursive: true });
    cookie = await login(app, "admin", "test-admin-password-1");
    prompts = [];
    Object.assign(config, {
      aiVisionEnabled: true,
      ollamaVisionModel: "test-model",
      ollamaBaseUrl: `http://127.0.0.1:${(ollama.address() as AddressInfo).port}`,
    });
  });

  afterEach(() => {
    Object.assign(config, { aiVisionEnabled: saved.aiVisionEnabled, ollamaVisionModel: saved.ollamaVisionModel, ollamaBaseUrl: saved.ollamaBaseUrl });
  });

  async function textFile(name: string, content: string) {
    await fs.writeFile(path.join(config.filesRoot, "docs", name), content);
    return prisma.fileDocument.create({
      data: { relPath: `docs/${name}`, fileName: name, fileSize: content.length, modifiedAt: new Date(), category: "drawing" },
    });
  }

  it("suggests drawing details from the file's text", async () => {
    const file = await textFile("ws104.txt", "TITLE: WET WELL GA  DWG No WS-104-M-001  REV B  DATE 31/03/2026");
    nextReply = 'Here you go: {"drawingNumber":"WS-104-M-001","title":"Wet well GA","revision":"B","discipline":"mechanical","status":null,"drawingDate":"2026-03-31"}';
    const res = await app.inject({ method: "POST", url: `/api/files/${file.id}/ai/drawing-details`, headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.json().suggestion).toEqual({
      drawingNumber: "WS-104-M-001",
      title: "Wet well GA",
      revision: "B",
      discipline: "mechanical",
      drawingDate: "2026-03-31",
    });
    expect(prompts[0]).toContain("DWG No WS-104-M-001");
  });

  it("summarises a document, and reports clearly when AI is off", async () => {
    const file = await textFile("report.txt", "Condition assessment of Hillcrest pump station. Pump 2 bearings worn.");
    nextReply = "Condition report for Hillcrest pump station; pump 2 needs new bearings.";
    const res = await app.inject({ method: "POST", url: `/api/files/${file.id}/ai/summary`, headers: { cookie } });
    expect(res.json()).toEqual({ summary: "Condition report for Hillcrest pump station; pump 2 needs new bearings." });

    config.aiVisionEnabled = false;
    const off = await app.inject({ method: "POST", url: `/api/files/${file.id}/ai/summary`, headers: { cookie } });
    expect(off.statusCode).toBe(502);
    expect(off.json().error).toMatch(/turned off/);
  });

  it("answers a plain-English search with merged keyword results inside the date range", async () => {
    const asset = await prisma.asset.create({ data: { name: "Hillcrest Pump Station" } });
    const media = (day: string, id: string) =>
      prisma.mediaItem.create({
        data: { id, relPath: `${id}.jpg`, fileName: `${id}.jpg`, kind: "PHOTO", fileSize: 1, modifiedAt: new Date(), capturedAt: new Date(day), assetId: asset.id },
      });
    await media("2026-03-10", "march");
    await media("2026-06-10", "june");
    await prisma.drawing.create({ data: { title: "Hillcrest wet well", drawingNumber: "WS-104" } });

    nextReply = '{"keywords":["Hillcrest","wet well"],"from":"2026-03-01","to":"2026-03-31"}';
    const res = await app.inject({
      method: "GET",
      url: `/api/search/ask?question=${encodeURIComponent("photos of Hillcrest from March")}`,
      headers: { cookie },
    });
    const body = res.json();
    expect(body.interpretation).toEqual({ keywords: ["Hillcrest", "wet well"], from: "2026-03-01", to: "2026-03-31" });
    expect(body.media.map((m: { id: string }) => m.id)).toEqual(["march"]);
    expect(body.assets.map((a: { name: string }) => a.name)).toEqual(["Hillcrest Pump Station"]);
    expect(body.drawings).toHaveLength(0); // drawingDate unset, so outside the range
  });

  it("serves drawings, files, media and inspections to API-key clients, and lists them in OpenAPI", async () => {
    const raw = generateApiKey();
    await prisma.apiKey.create({ data: { label: "SirisAI", keyHash: hashApiKey(raw), keyPrefix: "x", scopes: "read" } });
    const get = (url: string) => app.inject({ method: "GET", url, headers: { "x-api-key": raw } });

    const type = await prisma.assetType.create({ data: { key: "ps", label: "Pump Station" } });
    const asset = await prisma.asset.create({ data: { name: "Hillcrest PS", inspectionIntervalDays: 30, lastInspectedAt: new Date("2026-01-01") } });
    const d = await prisma.drawing.create({
      data: { title: "Wet well", drawingNumber: "WS-104", revision: "B", lat: -37.8, lon: 145, assetTypes: { connect: { id: type.id } }, assets: { connect: { id: asset.id } } },
    });
    await prisma.drawing.create({ data: { title: "Wet well", drawingNumber: "WS-104", revision: "A" } });
    await textFile("plan.txt", "x");
    await prisma.mediaItem.create({ data: { id: "m1", relPath: "m1.jpg", fileName: "m1.jpg", kind: "PHOTO", fileSize: 1, modifiedAt: new Date() } });

    const list = (await get("/api/external/drawings?q=WS-104")).json();
    expect(list.items).toHaveLength(2);
    const detail = (await get(`/api/external/drawings/${d.id}`)).json();
    expect(detail).toMatchObject({ assetTypes: ["Pump Station"], assets: [{ name: "Hillcrest PS" }], location: { lat: -37.8, lon: 145 } });
    expect(detail.revisions.map((r: { revision: string }) => r.revision)).toEqual(["A"]);

    expect((await get("/api/external/files?category=drawing")).json().items[0].fileName).toBe("plan.txt");
    expect((await get("/api/external/media/m1")).json()).toMatchObject({ fileName: "m1.jpg", tags: [] });
    expect((await get("/api/external/inspections-due")).json().items[0]).toMatchObject({ name: "Hillcrest PS", overdue: true });
    expect((await get("/api/external/search?q=wet")).json().drawings).toHaveLength(2);
    expect((await app.inject({ method: "GET", url: "/api/external/drawings" })).statusCode).toBe(401);

    const ops = JSON.stringify((await app.inject({ method: "GET", url: "/api/openapi.json" })).json());
    for (const op of ["searchArchive", "listDrawings", "getDrawing", "listFiles", "getMedia", "listInspectionsDue"]) {
      expect(ops).toContain(op);
    }
    expect(ops).not.toContain("standards");
  });
});
