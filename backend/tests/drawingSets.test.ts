import type { FastifyInstance } from "fastify";
import fs from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { config } from "../src/config.js";
import { prisma } from "../src/db.js";
import { guessFromTitleBlock } from "../src/services/drawingSets.js";
import { createUser, login, resetDb } from "./helpers.js";
import { makePdf } from "./pdfFixture.js";

const SET_PAGES = [
  ["HILLCREST PUMP STATION UPGRADE", "DRAWING SET - COVER SHEET"],
  ["DRAWING NO: WS-200-C-001   REV: B", "TITLE: SITE PLAN"],
  ["DRAWING NO: WS-200-M-002   REV: A", "TITLE: WET WELL GENERAL ARRANGEMENT"],
];

function multipart(fields: Record<string, string>, file: { name: string; content: Buffer }) {
  const boundary = "----setboundary";
  const head = Object.entries(fields)
    .map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)
    .join("");
  return {
    payload: Buffer.concat([
      Buffer.from(`${head}--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: application/pdf\r\n\r\n`),
      file.content,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
  };
}

describe("guessFromTitleBlock", () => {
  it("reads common title-block labels", () => {
    expect(guessFromTitleBlock("DRAWING NO: WS-200-C-001 REV: B\nTITLE: SITE PLAN    SCALE 1:500")).toEqual({
      drawingNumber: "WS-200-C-001",
      revision: "B",
      title: "SITE PLAN",
    });
    expect(guessFromTitleBlock("nothing useful here")).toEqual({});
  });
});

describe("drawing sets", () => {
  let app: FastifyInstance;
  let cookie: string;
  let ollama: http.Server;
  const saved = { aiVisionEnabled: config.aiVisionEnabled, ollamaVisionModel: config.ollamaVisionModel, ollamaBaseUrl: config.ollamaBaseUrl };

  const upload = async (name: string, content: Buffer, data?: object, c = cookie) => {
    const body = multipart(data ? { data: JSON.stringify(data) } : {}, { name, content });
    return app.inject({ method: "POST", url: "/api/drawing-sets/upload", headers: { ...body.headers, cookie: c }, payload: body.payload });
  };

  async function settled(id: string) {
    for (let i = 0; i < 200; i++) {
      const set = (await app.inject({ method: "GET", url: `/api/drawing-sets/${id}`, headers: { cookie } })).json();
      if (set.status !== "processing") return set;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("set never finished processing");
  }

  const exists = (rel: string) => fs.access(path.join(config.filesRoot, rel)).then(() => true, () => false);

  beforeAll(async () => {
    app = await buildApp({ logger: false });
    ollama = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const prompt: string = JSON.parse(body).prompt;
        let response = "{}";
        if (prompt.includes("sheets of one engineering drawing set")) {
          response = '{"name": "Hillcrest PS Upgrade — Civil & Mechanical", "description": "Upgrade drawings."}';
        } else if (prompt.includes("WS-200-C-001")) {
          response = '{"drawingNumber":"WS-200-C-001","title":"Site plan","revision":"B","discipline":"civil"}';
        } else if (prompt.includes("WS-200-M-002")) {
          response = '{"drawingNumber":"WS-200-M-002","title":"Wet well GA","revision":"A","discipline":"mechanical"}';
        } else if (prompt.includes("COVER SHEET")) {
          response = '{"title":"Cover sheet","drawingNumber":null}';
        }
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ response }));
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
    await fs.mkdir(config.filesRoot, { recursive: true });
    cookie = await login(app, "admin", "test-admin-password-1");
  });

  afterEach(() => Object.assign(config, saved));

  it("without AI: splits the PDF into sheets, reads title blocks, links assets, files under the set name", async () => {
    const type = await prisma.assetType.create({ data: { key: "ps", label: "Pump Station" } });
    const site = await prisma.asset.create({ data: { name: "Hillcrest PS" } });
    const res = await upload("WS-200 issued set.pdf", makePdf(SET_PAGES), { assetTypeIds: [type.id], assetIds: [site.id] });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ status: "processing", name: "WS 200 issued set" });

    const set = await settled(res.json().id);
    expect(set).toMatchObject({ status: "ready", sheetCount: 3, progress: 3, aiNamed: false, name: "WS 200 issued set" });
    expect(set.file.relPath).toBe("Drawings/WS 200 issued set/WS-200 issued set.pdf");
    expect(set.drawings.map((d: { sheetNumber: number; drawingNumber: string | null; title: string; revision: string | null }) => [d.sheetNumber, d.drawingNumber, d.title, d.revision])).toEqual([
      [1, null, "Sheet 1", null],
      [2, "WS-200-C-001", "SITE PLAN", "B"],
      [3, "WS-200-M-002", "WET WELL GENERAL ARRANGEMENT", "A"],
    ]);
    expect(set.drawings[1].file.relPath).toBe("Drawings/WS 200 issued set/WS-200-C-001 SITE PLAN.pdf");
    expect(set.drawings[1].assetTypes.map((t: { label: string }) => t.label)).toEqual(["Pump Station"]);
    expect(set.drawings[1].assets.map((a: { name: string }) => a.name)).toEqual(["Hillcrest PS"]);
    expect(await exists("Drawings/WS 200 issued set/WS-200-C-001 SITE PLAN.pdf")).toBe(true);
    const sheetFile = await prisma.fileDocument.findUniqueOrThrow({ where: { id: set.drawings[1].file.id } });
    expect(sheetFile).toMatchObject({ category: "drawing", assetId: site.id, needsReview: false });
  });

  it("with AI: names each sheet and the set, and files under the AI's set name", async () => {
    Object.assign(config, {
      aiVisionEnabled: true,
      ollamaVisionModel: "fake",
      ollamaBaseUrl: `http://127.0.0.1:${(ollama.address() as AddressInfo).port}`,
    });
    const res = await upload("scan_0042.pdf", makePdf(SET_PAGES));
    const set = await settled(res.json().id);
    expect(set).toMatchObject({ status: "ready", aiNamed: true, name: "Hillcrest PS Upgrade — Civil & Mechanical", description: "Upgrade drawings." });
    expect(set.drawings.map((d: { title: string; discipline: string | null }) => [d.title, d.discipline])).toEqual([
      ["Cover sheet", null],
      ["Site plan", "civil"],
      ["Wet well GA", "mechanical"],
    ]);
    expect(set.file.relPath).toBe("Drawings/Hillcrest PS Upgrade — Civil & Mechanical/scan_0042.pdf");
    expect(await exists("Drawings/Hillcrest PS Upgrade — Civil & Mechanical/WS-200-M-002 Wet well GA.pdf")).toBe(true);
  });

  it("saves the review: set name, each sheet's fields, links for every sheet, and renames files to match", async () => {
    const set = await settled((await upload("set.pdf", makePdf(SET_PAGES))).json().id);
    const type = await prisma.assetType.create({ data: { key: "res", label: "Reservoir" } });
    const [cover, site] = set.drawings;

    const res = await app.inject({
      method: "PATCH",
      url: `/api/drawing-sets/${set.id}`,
      headers: { cookie },
      payload: {
        name: "Reservoir 3 Outlet Works",
        drawings: [
          { id: cover.id, title: "Cover and index", drawingNumber: "R3-000" },
          { id: site.id, discipline: "Civil", status: "as built" },
        ],
        assetTypeIds: [type.id],
      },
    });
    expect(res.statusCode).toBe(200);
    const after = res.json();
    expect(after.name).toBe("Reservoir 3 Outlet Works");
    expect(after.drawings[0]).toMatchObject({ title: "Cover and index", drawingNumber: "R3-000" });
    expect(after.drawings[1]).toMatchObject({ discipline: "civil", status: "as built", title: "SITE PLAN" });
    expect(after.drawings.every((d: { assetTypes: unknown[] }) => d.assetTypes.length === 1)).toBe(true);
    expect(after.drawings[0].file.relPath).toBe("Drawings/Reservoir 3 Outlet Works/R3-000 Cover and index.pdf");
    expect(after.file.relPath).toBe("Drawings/Reservoir 3 Outlet Works/set.pdf");
    expect(await exists("Drawings/set/set.pdf")).toBe(false);

    // Keep the files where they are when asked.
    const keep = await app.inject({
      method: "PATCH",
      url: `/api/drawing-sets/${set.id}`,
      headers: { cookie },
      payload: { name: "Renamed again", renameFiles: false },
    });
    expect(keep.json().file.relPath).toBe("Drawings/Reservoir 3 Outlet Works/set.pdf");
  });

  it("rejects bad review edits, non-PDFs and viewers, and deleting keeps the files", async () => {
    const set = await settled((await upload("set.pdf", makePdf(SET_PAGES))).json().id);
    const other = await prisma.drawing.create({ data: { title: "Elsewhere" } });
    const patch = (payload: object) => app.inject({ method: "PATCH", url: `/api/drawing-sets/${set.id}`, headers: { cookie }, payload });
    expect((await patch({ name: " " })).statusCode).toBe(400);
    expect((await patch({ drawings: [{ id: other.id, title: "x" }] })).statusCode).toBe(400);
    expect((await patch({ drawings: [{ id: set.drawings[0].id, title: "" }] })).statusCode).toBe(400);
    expect((await patch({ assetIds: ["missing"] })).statusCode).toBe(400);

    const notPdf = await upload("notes.txt", Buffer.from("hello"));
    expect(notPdf.statusCode).toBe(400);
    expect(await exists("Drawings/notes.txt")).toBe(false);

    await createUser("viewer1", "viewer-password-1", "viewer");
    const viewer = await login(app, "viewer1", "viewer-password-1");
    expect((await upload("v.pdf", makePdf(SET_PAGES), undefined, viewer)).statusCode).toBe(403);

    const sheetPath = set.drawings[1].file.relPath;
    expect((await app.inject({ method: "DELETE", url: `/api/drawing-sets/${set.id}`, headers: { cookie } })).statusCode).toBe(204);
    expect(await prisma.drawing.count({ where: { title: { not: "Elsewhere" } } })).toBe(0);
    expect(await exists(sheetPath)).toBe(true);
  });

  it("a multi-sheet PDF uploaded as a single drawing becomes a set; a one-sheet PDF stays one drawing", async () => {
    const site = await prisma.asset.create({ data: { name: "Bore 7" } });
    const send = (name: string, content: Buffer, data: object) => {
      const body = multipart({ data: JSON.stringify(data) }, { name, content });
      return app.inject({ method: "POST", url: "/api/drawings/upload", headers: { ...body.headers, cookie }, payload: body.payload });
    };

    const multi = await send("bore7.pdf", makePdf(SET_PAGES), { title: "Bore 7 headworks", assetIds: [site.id] });
    expect(multi.statusCode).toBe(202);
    expect(multi.json()).toMatchObject({ kind: "set", name: "Bore 7 headworks" });
    const set = await settled(multi.json().id);
    expect(set.drawings).toHaveLength(3);
    expect(set.drawings.every((d: { assets: { name: string }[] }) => d.assets[0]?.name === "Bore 7")).toBe(true);
    expect(set.file.relPath).toBe("Drawings/Bore 7 headworks/bore7.pdf");

    const single = await send("one.pdf", makePdf([SET_PAGES[1]]), {});
    expect(single.statusCode).toBe(201);
    expect(single.json()).toMatchObject({ title: "one", setId: null, file: { relPath: "Drawings/one.pdf" } });
  });

  it("a broken PDF fails clearly instead of hanging", async () => {
    const set = await settled((await upload("broken.pdf", Buffer.from("%PDF-1.4 not really"))).json().id);
    expect(set.status).toBe("failed");
    expect(set.error).toMatch(/pages|PDF/);
  });
});
