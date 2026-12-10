import type { FastifyInstance } from "fastify";
import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { config } from "../src/config.js";
import { prisma } from "../src/db.js";
import { removeRetiredStandardsDocs } from "../src/services/retiredStandards.js";
import { createUser, login, resetDb } from "./helpers.js";

function multipart(fields: Record<string, string>, file: { name: string; content: string }) {
  const boundary = "----drawingboundary";
  const parts = Object.entries(fields).map(
    ([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
  );
  parts.push(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: application/pdf\r\n\r\n${file.content}\r\n`,
  );
  return {
    payload: parts.join("") + `--${boundary}--\r\n`,
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
  };
}

describe("drawings", () => {
  let app: FastifyInstance;
  let cookie: string;

  const req = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
    app.inject({ method, url, headers: { cookie }, ...(payload !== undefined ? { payload: payload as object } : {}) });

  beforeAll(async () => {
    app = await buildApp({ logger: false });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDb();
    await fs.rm(config.filesRoot, { recursive: true, force: true });
    await fs.mkdir(config.filesRoot, { recursive: true });
    cookie = await login(app, "admin", "test-admin-password-1");
  });

  it("creates a drawing linked to asset types and assets, with location, and filters by them", async () => {
    const pumpType = await prisma.assetType.create({ data: { key: "pump", label: "Pump Station" } });
    const tankType = await prisma.assetType.create({ data: { key: "tank", label: "Reservoir" } });
    const site = await prisma.asset.create({ data: { name: "Hillcrest PS", assetTypeId: pumpType.id } });

    const res = await req("POST", "/api/drawings", {
      title: " Standard wet well arrangement ",
      drawingNumber: "WS-104",
      revision: "B",
      discipline: "Mechanical",
      status: "Issued for construction",
      drawingDate: "2026-03-31",
      lat: -37.81,
      lon: 144.96,
      assetTypeIds: [pumpType.id],
      assetIds: [site.id],
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      title: "Standard wet well arrangement",
      discipline: "mechanical",
      status: "issued for construction",
      lat: -37.81,
      assetTypes: [{ label: "Pump Station" }],
      assets: [{ name: "Hillcrest PS" }],
    });

    const byType = await req("GET", `/api/drawings?assetTypeId=${pumpType.id}`);
    expect(byType.json()).toHaveLength(1);
    expect((await req("GET", `/api/drawings?assetTypeId=${tankType.id}`)).json()).toHaveLength(0);
    expect((await req("GET", "/api/drawings?q=WS-104")).json()).toHaveLength(1);
    expect((await req("GET", "/api/drawings?discipline=mechanical")).json()).toHaveLength(1);
  });

  it("validates input", async () => {
    for (const payload of [
      { title: "" },
      { title: "x", lat: 120 },
      { title: "x", drawingDate: "not a date" },
      { title: "x", assetTypeIds: ["nope"] },
      { title: "x", assetIds: "nope" },
      { title: "x", fileId: "nope" },
    ]) {
      expect((await req("POST", "/api/drawings", payload)).statusCode).toBe(400);
    }
  });

  it("edits links (replacing them), lists revisions by drawing number, and deletes only the record", async () => {
    const a = await prisma.assetType.create({ data: { key: "a", label: "A" } });
    const b = await prisma.assetType.create({ data: { key: "b", label: "B" } });
    const revA = (await req("POST", "/api/drawings", { title: "Plan", drawingNumber: "D-1", revision: "A", assetTypeIds: [a.id] })).json();
    const revB = (await req("POST", "/api/drawings", { title: "Plan", drawingNumber: "D-1", revision: "B" })).json();

    const edited = await req("PATCH", `/api/drawings/${revA.id}`, { assetTypeIds: [b.id], status: "superseded" });
    expect(edited.json().assetTypes.map((t: { label: string }) => t.label)).toEqual(["B"]);

    const detail = (await req("GET", `/api/drawings/${revA.id}`)).json();
    expect(detail.revisions.map((r: { id: string }) => r.id)).toEqual([revB.id]);

    expect((await req("DELETE", `/api/drawings/${revB.id}`)).statusCode).toBe(204);
    expect((await req("GET", `/api/drawings/${revB.id}`)).statusCode).toBe(404);
  });

  it("uploads a drawing's file onto the files volume under Drawings/ and creates both records", async () => {
    const site = await prisma.asset.create({ data: { name: "Hillcrest PS" } });
    const body = multipart(
      { data: JSON.stringify({ drawingNumber: "WS-200", assetIds: [site.id] }) },
      { name: "WS-200_site-plan.pdf", content: "%PDF plan" },
    );
    const res = await app.inject({
      method: "POST",
      url: "/api/drawings/upload",
      headers: { ...body.headers, cookie },
      payload: body.payload,
    });
    expect(res.statusCode).toBe(201);
    const drawing = res.json();
    expect(drawing).toMatchObject({
      title: "WS 200 site plan",
      drawingNumber: "WS-200",
      file: { relPath: "Drawings/WS-200_site-plan.pdf" },
    });
    const file = await prisma.fileDocument.findUniqueOrThrow({ where: { id: drawing.file.id } });
    expect(file).toMatchObject({ category: "drawing", assetId: site.id, needsReview: false });
    expect(await fs.readFile(path.join(config.filesRoot, "Drawings/WS-200_site-plan.pdf"), "utf8")).toBe("%PDF plan");

    // A bad drawing body leaves nothing behind on disk.
    const bad = multipart({ data: JSON.stringify({ lat: 500 }) }, { name: "bad.pdf", content: "x" });
    const badRes = await app.inject({ method: "POST", url: "/api/drawings/upload", headers: { ...bad.headers, cookie }, payload: bad.payload });
    expect(badRes.statusCode).toBe(400);
    await expect(fs.access(path.join(config.filesRoot, "Drawings/bad.pdf"))).rejects.toThrow();
  });

  it("imports drawing-typed files once, keeps the drawing when its file goes, and refuses double-linking", async () => {
    const site = await prisma.asset.create({ data: { name: "Reservoir 3" } });
    const file = await prisma.fileDocument.create({
      data: { relPath: "old/R3_outlet.dwg", fileName: "R3_outlet.dwg", fileSize: 1, modifiedAt: new Date(), category: "drawing", assetId: site.id },
    });
    await prisma.fileDocument.create({
      data: { relPath: "old/notes.pdf", fileName: "notes.pdf", fileSize: 1, modifiedAt: new Date(), category: "document" },
    });

    expect((await req("GET", "/api/drawings/facets")).json().unlinkedFiles).toBe(1);
    expect((await req("POST", "/api/drawings/import-files")).json()).toEqual({ created: 1 });
    expect((await req("POST", "/api/drawings/import-files")).json()).toEqual({ created: 0 });

    const [drawing] = (await req("GET", "/api/drawings")).json();
    expect(drawing).toMatchObject({ title: "R3 outlet", assets: [{ name: "Reservoir 3" }], file: { id: file.id } });

    expect((await req("POST", "/api/drawings", { title: "Dup", fileId: file.id })).statusCode).toBe(400);

    await prisma.fileDocument.delete({ where: { id: file.id } });
    const after = (await req("GET", `/api/drawings/${drawing.id}`)).json();
    expect(after.file).toBeNull();
  });

  it("viewers can read but not change drawings", async () => {
    await createUser("viewer1", "viewer-password-1", "viewer");
    const viewer = await login(app, "viewer1", "viewer-password-1");
    const list = await app.inject({ method: "GET", url: "/api/drawings", headers: { cookie: viewer } });
    expect(list.statusCode).toBe(200);
    const create = await app.inject({ method: "POST", url: "/api/drawings", headers: { cookie: viewer }, payload: { title: "x" } });
    expect(create.statusCode).toBe(403);
  });

  it("standards are gone, and their leftover reference documents are removed once", async () => {
    expect((await req("GET", "/api/standards")).statusCode).toBe(404);
    const dir = path.join(config.dataDir, "standards-docs", "p1");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, "spec.pdf"), "x");
    expect(await removeRetiredStandardsDocs()).toBe(1);
    expect(await removeRetiredStandardsDocs()).toBe(0);
  });
});
