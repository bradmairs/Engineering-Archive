import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { createUser, login, resetDb } from "./helpers.js";

let app: FastifyInstance;
let cookie: string;
let assetId: string;
beforeAll(async () => {
  app = await buildApp({ logger: false });
});
afterAll(() => app.close());
beforeEach(async () => {
  await resetDb();
  cookie = await login(app, "admin", "test-admin-password-1");
  assetId = (await prisma.asset.create({ data: { name: "PS1", inspectionIntervalDays: 30 } })).id;
});
const call = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object, as = cookie) =>
  app.inject({ method, url, headers: { cookie: as }, ...(payload ? { payload } : {}) });
const media = (id: string, asset: string | null) =>
  prisma.mediaItem.create({ data: { id, relPath: id, fileName: id, kind: "PHOTO", fileSize: 1, modifiedAt: new Date(), assetId: asset } });
const last = async () => (await prisma.asset.findUniqueOrThrow({ where: { id: assetId } })).lastInspectedAt?.toISOString();

describe("inspection history", () => {
  it("records condition, notes and photos, newest first", async () => {
    await media("m1", assetId);
    const a = await call("POST", `/api/assets/${assetId}/inspections`, { inspectedAt: "2026-05-01T02:00:00Z", condition: 2, notes: " Seal weeping ", mediaIds: ["m1"] });
    expect(a.statusCode).toBe(201);
    expect(a.json()).toMatchObject({ condition: 2, notes: "Seal weeping", createdBy: "admin", media: [{ id: "m1" }] });
    await call("POST", `/api/assets/${assetId}/inspections`, { inspectedAt: "2026-06-01T02:00:00Z", condition: 4 });
    expect((await call("GET", `/api/assets/${assetId}/inspections`)).json().map((i: { condition: number }) => i.condition)).toEqual([4, 2]);
  });

  it("keeps the last-inspected date true when one is added late, moved or deleted", async () => {
    const newer = (await call("POST", `/api/assets/${assetId}/inspections`, { inspectedAt: "2026-06-01T02:00:00Z" })).json();
    await call("POST", `/api/assets/${assetId}/inspections`, { inspectedAt: "2026-05-01T02:00:00Z" });
    expect(await last()).toBe("2026-06-01T02:00:00.000Z");
    await call("PATCH", `/api/inspections/${newer.id}`, { inspectedAt: "2026-04-01T02:00:00Z" });
    expect(await last()).toBe("2026-05-01T02:00:00.000Z");
    for (const i of await prisma.inspection.findMany()) await call("DELETE", `/api/inspections/${i.id}`);
    expect(await last()).toBeUndefined();
  });

  it("'mark inspected' adds to the history", async () => {
    expect((await call("POST", `/api/assets/${assetId}/mark-inspected`)).json().lastInspectedAt).toBeTruthy();
    expect(await prisma.inspection.count({ where: { assetId } })).toBe(1);
  });

  it("refuses bad values, other assets' photos, and viewers", async () => {
    await media("other", null);
    for (const body of [{ condition: 6 }, { condition: 1.5 }, { inspectedAt: "nope" }, { inspectedAt: "2999-01-01" }, { mediaIds: ["other"] }, { notes: 5 }]) {
      expect((await call("POST", `/api/assets/${assetId}/inspections`, body)).statusCode).toBe(400);
    }
    expect((await call("POST", "/api/assets/nope/inspections", {})).statusCode).toBe(404);
    await createUser("v", "viewer-password", "viewer");
    const viewer = await login(app, "v", "viewer-password");
    expect((await call("POST", `/api/assets/${assetId}/inspections`, {}, viewer)).statusCode).toBe(403);
    expect((await call("GET", `/api/assets/${assetId}/inspections`, undefined, viewer)).statusCode).toBe(200);
  });
});
