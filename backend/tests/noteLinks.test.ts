import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { createUser, login, resetDb } from "./helpers.js";

describe("Obsidian note links", () => {
  let app: FastifyInstance;
  let cookie: string;

  const post = (payload: Record<string, unknown>, c = cookie) =>
    app.inject({ method: "POST", url: "/api/note-links", headers: { cookie: c }, payload });

  beforeAll(async () => {
    app = await buildApp({ logger: false });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDb();
    cookie = await login(app, "admin", "test-admin-password-1");
  });

  it("links notes to an asset and a drawing, defaulting the label to the note's name", async () => {
    const asset = await prisma.asset.create({ data: { name: "Hillcrest PS" } });
    const drawing = await prisma.drawing.create({ data: { title: "Wet well" } });

    const a = await post({ assetId: asset.id, url: "obsidian://open?vault=Siris&file=Work%2FSites%2FHillcrest%20PS.md" });
    expect(a.statusCode).toBe(201);
    expect(a.json()).toMatchObject({ label: "Hillcrest PS", assetId: asset.id, drawingId: null });

    const d = await post({ drawingId: drawing.id, url: "obsidian://open?vault=Siris&file=Drawings%2FWS-104", label: "Design notes" });
    expect(d.json()).toMatchObject({ label: "Design notes", drawingId: drawing.id });

    const again = await post({ assetId: asset.id, url: "obsidian://open?vault=Siris&file=Work%2FSites%2FHillcrest%20PS.md" });
    expect(again.statusCode).toBe(200);
    expect(again.json().id).toBe(a.json().id);

    const list = await app.inject({ method: "GET", url: `/api/note-links?assetId=${asset.id}`, headers: { cookie } });
    expect(list.json().map((l: { label: string }) => l.label)).toEqual(["Hillcrest PS"]);

    expect((await app.inject({ method: "DELETE", url: `/api/note-links/${a.json().id}`, headers: { cookie } })).statusCode).toBe(204);
    await prisma.drawing.delete({ where: { id: drawing.id } });
    expect(await prisma.noteLink.count()).toBe(0);
  });

  it("only accepts obsidian:// links for exactly one existing asset or drawing", async () => {
    const asset = await prisma.asset.create({ data: { name: "Bore 7" } });
    for (const url of ["javascript:alert(1)", "https://example.com", "not a url", ""]) {
      expect((await post({ assetId: asset.id, url })).statusCode).toBe(400);
    }
    const ok = "obsidian://open?vault=Siris&file=x";
    expect((await post({ url: ok })).statusCode).toBe(400);
    expect((await post({ assetId: asset.id, drawingId: "x", url: ok })).statusCode).toBe(400);
    expect((await post({ assetId: "missing", url: ok })).statusCode).toBe(400);

    await createUser("viewer1", "viewer-password-1", "viewer");
    const viewer = await login(app, "viewer1", "viewer-password-1");
    expect((await post({ assetId: asset.id, url: ok }, viewer)).statusCode).toBe(403);
  });
});
