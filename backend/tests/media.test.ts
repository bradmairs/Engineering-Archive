import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { createUser, login, resetDb } from "./helpers.js";

const ADMIN_USERNAME = "admin";
const ADMIN_PASSWORD = "test-admin-password-1";

async function seedMediaItem() {
  return prisma.mediaItem.create({
    data: {
      id: "testmedia1",
      relPath: "test/photo.jpg",
      fileName: "photo.jpg",
      kind: "PHOTO",
      fileSize: 1234,
      modifiedAt: new Date(),
      gpsLat: -36.1167,
      gpsLon: 145.6667,
      needsReview: false,
    },
  });
}

describe("media geo relocate (PATCH /api/media/:id)", () => {
  let app: FastifyInstance;
  let adminCookie: string;

  beforeAll(async () => {
    app = await buildApp({ logger: false });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDb();
    await seedMediaItem();
    adminCookie = await login(app, ADMIN_USERNAME, ADMIN_PASSWORD);
  });

  it("moves the pin and re-resolves gpsLat/gpsLon on the item", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: "/api/media/testmedia1",
      headers: { cookie: adminCookie },
      payload: { gpsLat: -37.8136, gpsLon: 144.9631 },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.gpsLat).toBeCloseTo(-37.8136);
    expect(body.gpsLon).toBeCloseTo(144.9631);

    const inDb = await prisma.mediaItem.findUniqueOrThrow({ where: { id: "testmedia1" } });
    expect(inDb.gpsLat).toBeCloseTo(-37.8136);
    expect(inDb.gpsLon).toBeCloseTo(144.9631);
  });

  it("records a media.relocate audit entry with the before/after coordinates", async () => {
    await app.inject({
      method: "PATCH",
      url: "/api/media/testmedia1",
      headers: { cookie: adminCookie },
      payload: { gpsLat: -37.8136, gpsLon: 144.9631 },
    });

    const entry = await prisma.auditLog.findFirst({ where: { action: "media.relocate" } });
    expect(entry).not.toBeNull();
    const detail = JSON.parse(entry!.detail!);
    expect(detail.from).toEqual({ lat: -36.1167, lon: 145.6667 });
    expect(detail.to).toEqual({ lat: -37.8136, lon: 144.9631 });
  });

  it("rejects out-of-range coordinates with 400", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: "/api/media/testmedia1",
      headers: { cookie: adminCookie },
      payload: { gpsLat: 999, gpsLon: 144.9631 },
    });
    expect(res.statusCode).toBe(400);

    // The item's coordinates are untouched.
    const inDb = await prisma.mediaItem.findUniqueOrThrow({ where: { id: "testmedia1" } });
    expect(inDb.gpsLat).toBeCloseTo(-36.1167);
  });

  it("404s for an item that doesn't exist", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: "/api/media/does-not-exist",
      headers: { cookie: adminCookie },
      payload: { gpsLat: -37.8, gpsLon: 144.9 },
    });
    expect(res.statusCode).toBe(404);
  });

  it("a viewer cannot move a pin", async () => {
    await createUser("viewer1", "viewer-password-1", "viewer");
    const viewerCookie = await login(app, "viewer1", "viewer-password-1");

    const res = await app.inject({
      method: "PATCH",
      url: "/api/media/testmedia1",
      headers: { cookie: viewerCookie },
      payload: { gpsLat: -37.8, gpsLon: 144.9 },
    });
    expect(res.statusCode).toBe(403);
  });
});
