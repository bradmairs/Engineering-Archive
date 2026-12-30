import type { FastifyInstance } from "fastify";
import fs from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { config } from "../src/config.js";
import { prisma } from "../src/db.js";
import { readDescription } from "../src/services/aiAnalysis.js";
import { AUTO_TAGS, autoTags, tagDescribed, tagsInText } from "../src/services/autoTags.js";
import { login, resetDb } from "./helpers.js";

describe("tags named in a description", () => {
  it("finds them in order, plurals and longer names included", () => {
    expect(tagsInText("Underground valve chamber with blue gate valves and rusty pipework")).toEqual(["Valve", "Chamber", "Corrosion", "Pipe"]);
    expect(tagsInText("A pumping station beside a concrete reservoir")).toEqual(["Pump station", "Reservoir"]);
    expect(tagsInText("Open pit, two pumps")).toEqual(["Pit", "Pump"]);
  });

  it("isn't fooled by parts of words, measurements or what isn't there", () => {
    expect(tagsInText("A spitfire over the pumpkin patch")).toEqual([]);
    expect(tagsInText("A trench two meters deep")).toEqual(["Excavation"]);
    expect(tagsInText("Steel tank, no visible corrosion or leaks")).toEqual(["Tank"]);
    expect(tagsInText("No corrosion on the tank")).toEqual(["Tank"]);
    expect(tagsInText(null)).toEqual([]);
  });

  it("keeps the model to the list", () => {
    expect(autoTags(["valve", "Unicorn", 7, "PIT"], "A pump")).toEqual(["Valve", "Pit", "Pump"]);
    expect(autoTags("valve", null)).toEqual([]);
    expect(new Set(AUTO_TAGS.map(([t]) => t.toLowerCase())).size).toBe(AUTO_TAGS.length);
  });

  it("reads a structured reply, or only a sentence", () => {
    expect(readDescription('{"description":"Meter in a pit","tags":["Pipe"]}')).toEqual({ description: "Meter in a pit", tags: ["Pipe", "Meter", "Pit"] });
    expect(readDescription("Meter in a pit")).toEqual({ description: "Meter in a pit", tags: ["Meter", "Pit"] });
    expect(readDescription('{"description":"Meter in')).toBeNull();
  });
});

describe("tagging and reviewing photos", () => {
  let app: FastifyInstance;
  let cookie: string;
  let ollama: http.Server;
  let requests: { format?: unknown }[] = [];
  let answer: (body: { format?: unknown }) => { status?: number; response?: string };
  const saved = { ...config };
  const n = { value: 0 };

  beforeAll(async () => {
    app = await buildApp({ logger: false });
    ollama = http.createServer((req, res) => {
      let text = "";
      req.on("data", (c) => (text += c));
      req.on("end", () => {
        const body = JSON.parse(text);
        requests.push(body);
        const { status = 200, response } = answer(body);
        res.statusCode = status;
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
    cookie = await login(app, "admin", "test-admin-password-1");
    requests = [];
    Object.assign(config, { aiVisionEnabled: true, ollamaVisionModel: "test-model", ollamaBaseUrl: `http://127.0.0.1:${(ollama.address() as AddressInfo).port}` });
  });
  afterEach(() => {
    const { aiVisionEnabled, ollamaVisionModel, ollamaBaseUrl, autoTagEnabled } = saved;
    Object.assign(config, { aiVisionEnabled, ollamaVisionModel, ollamaBaseUrl, autoTagEnabled });
  });

  async function photo(data: Record<string, unknown> = {}) {
    const fileName = `IMG_${++n.value}.jpg`;
    await fs.mkdir(config.mediaRoot, { recursive: true });
    await fs.writeFile(path.join(config.mediaRoot, fileName), "picture");
    return prisma.mediaItem.create({ data: { relPath: fileName, fileName, kind: "PHOTO", fileSize: 7, modifiedAt: new Date(), ...data } });
  }
  const tagsOf = async (id: string) => (await prisma.mediaTag.findMany({ where: { mediaItemId: id }, include: { tag: true } })).map((t) => t.tag.name).sort();
  const call = (method: "GET" | "POST", url: string, payload?: object) => app.inject({ method, url, headers: { cookie }, payload });

  it("tags a photo as it's analysed, keeping its own tags and the archive's spelling", async () => {
    await prisma.tag.create({ data: { name: "valve" } });
    const item = await photo({ tags: { create: { tag: { create: { name: "2026 audit" } } } } });
    answer = () => ({ response: '{"description":"A gate valve in a pit","tags":["Valve","Pipe"]}' });
    expect((await call("POST", `/api/media/${item.id}/analyze`)).statusCode).toBe(200);
    expect(await tagsOf(item.id)).toEqual(["2026 audit", "Pipe", "Pit", "valve"]);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.format).toBeTruthy();
  });

  it("asks an Ollama that can't do structured replies the plain way", async () => {
    const item = await photo();
    answer = (body) => (body.format ? { status: 400 } : { response: "Concrete reservoir" });
    await call("POST", `/api/media/${item.id}/analyze`);
    expect(await tagsOf(item.id)).toEqual(["Reservoir"]);
    expect((await prisma.mediaItem.findUniqueOrThrow({ where: { id: item.id } })).aiDescription).toBe("Concrete reservoir");
  });

  it("only describes when tagging is turned off", async () => {
    Object.assign(config, { autoTagEnabled: false });
    const item = await photo();
    answer = () => ({ response: "Concrete reservoir" });
    await call("POST", `/api/media/${item.id}/analyze`);
    expect(await tagsOf(item.id)).toEqual([]);
    expect(await tagDescribed()).toBe(0);
  });

  it("tags photos described earlier once, so a removed tag stays removed", async () => {
    const item = await photo({ aiDescription: "Pump beside a tank" });
    const undescribed = await photo();
    expect(await tagDescribed()).toBe(1);
    expect(await tagsOf(item.id)).toEqual(["Pump", "Tank"]);
    await prisma.mediaTag.deleteMany({ where: { mediaItemId: item.id, tag: { name: "Tank" } } });
    expect(await tagDescribed()).toBe(0);
    expect(await tagsOf(item.id)).toEqual(["Pump"]);
    expect(await tagsOf(undescribed.id)).toEqual([]);
  });

  it("finds photos by tag and part of the name together, in the Gallery and Search", async () => {
    const asset = await prisma.asset.create({ data: { name: "Hillcrest pump station" } });
    const wanted = await photo({ fileName: "2026-10-02_chamber.jpg", assetId: asset.id, tags: { create: { tag: { create: { name: "Valve" } } } } });
    await photo({ fileName: "2026-10-02_other.jpg" });
    for (const q of ["valve", "VALVE hillcrest", "chamb valve"]) {
      const list = (await call("GET", `/api/media?q=${encodeURIComponent(q)}`)).json();
      expect(list.items.map((i: { id: string }) => i.id)).toEqual([wanted.id]);
      expect(list.total).toBe(1);
      expect((await call("GET", `/api/search?q=${encodeURIComponent(q)}`)).json().media.map((i: { id: string }) => i.id)).toEqual([wanted.id]);
    }
    expect((await call("GET", "/api/media?q=valve%20other")).json().total).toBe(0);
  });

  it("keeps items in Review when they're filed, until they're marked reviewed, and can put them back", async () => {
    const asset = await prisma.asset.create({ data: { name: "Reservoir 2" } });
    const waiting = await photo();
    const reviewed = await photo({ needsReview: false });
    const ids = [waiting.id, reviewed.id];
    const inReview = async () => (await call("GET", "/api/media?needsReview=true")).json().items.map((i: { id: string }) => i.id);
    expect((await call("POST", "/api/media/bulk-assign", { ids, assetId: asset.id })).json()).toEqual({ count: 2 });
    expect(await inReview()).toEqual([waiting.id]);
    expect(await prisma.mediaItem.count({ where: { assetId: asset.id } })).toBe(2);
    expect((await call("POST", "/api/media/bulk-review", { ids, needsReview: false })).json()).toEqual({ count: 2 });
    expect(await inReview()).toEqual([]);
    await call("POST", "/api/media/bulk-review", { ids: [reviewed.id], needsReview: true });
    expect(await inReview()).toEqual([reviewed.id]);
    expect((await call("POST", "/api/media/bulk-review", { ids })).statusCode).toBe(400);
  });
});
