import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { createUser, login, resetDb } from "./helpers.js";

const ADMIN_USERNAME = "admin";
const ADMIN_PASSWORD = "test-admin-password-1";

describe("editing existing records", () => {
  let app: FastifyInstance;
  let cookie: string;

  const patch = (url: string, payload: Record<string, unknown>, headers = { cookie }) =>
    app.inject({ method: "PATCH", url, headers, payload });

  beforeAll(async () => {
    app = await buildApp({ logger: false });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDb();
    cookie = await login(app, ADMIN_USERNAME, ADMIN_PASSWORD);
  });

  describe("PATCH /api/assets/:id", () => {
    it("updates the editable details, trims text and audits from/to", async () => {
      const type = await prisma.assetType.create({ data: { key: "reservoir", label: "Reservoir" } });
      const asset = await prisma.asset.create({ data: { name: "Old name", description: "old" } });

      const res = await patch(`/api/assets/${asset.id}`, {
        name: "  Hillcrest Reservoir  ",
        assetTypeId: type.id,
        description: "",
        lat: -37.81,
        lon: 144.96,
        address: "1 Main Rd",
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        name: "Hillcrest Reservoir",
        assetTypeId: type.id,
        assetType: { label: "Reservoir" },
        description: null,
        lat: -37.81,
        lon: 144.96,
        address: "1 Main Rd",
      });

      const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "asset.update" } });
      const detail = JSON.parse(log.detail!);
      expect(detail.changes.name).toEqual({ from: "Old name", to: "Hillcrest Reservoir" });
      expect(detail.changes.description).toEqual({ from: "old", to: null });
    });

    it("ignores fields outside the whitelist", async () => {
      const asset = await prisma.asset.create({ data: { name: "Pump Station" } });
      const res = await patch(`/api/assets/${asset.id}`, { deletedAt: new Date().toISOString(), id: "hijack" });
      expect(res.statusCode).toBe(200);
      const after = await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } });
      expect(after.deletedAt).toBeNull();
    });

    it.each([
      [{ name: "   " }, "name"],
      [{ lat: 91 }, "lat"],
      [{ lon: "east" }, "lon"],
      [{ assetTypeId: "missing" }, "assetTypeId"],
      [{ inspectionIntervalDays: 1.5 }, "inspectionIntervalDays"],
      [{ serviceAreaGeoJson: "{not json" }, "serviceAreaGeoJson"],
    ])("rejects %j", async (payload, field) => {
      const asset = await prisma.asset.create({ data: { name: "Valve Pit" } });
      const res = await patch(`/api/assets/${asset.id}`, payload);
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toContain(field);
    });

    it("refuses a parent that would make a loop", async () => {
      const top = await prisma.asset.create({ data: { name: "Treatment Plant" } });
      const mid = await prisma.asset.create({ data: { name: "Pump Station", parentId: top.id } });
      const leaf = await prisma.asset.create({ data: { name: "Valve", parentId: mid.id } });

      expect((await patch(`/api/assets/${top.id}`, { parentId: top.id })).statusCode).toBe(400);
      expect((await patch(`/api/assets/${top.id}`, { parentId: leaf.id })).statusCode).toBe(400);

      const ok = await patch(`/api/assets/${leaf.id}`, { parentId: top.id });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().parentId).toBe(top.id);
    });

    it("404s for a trashed asset, and viewers can't edit", async () => {
      const trashed = await prisma.asset.create({ data: { name: "Gone", deletedAt: new Date() } });
      expect((await patch(`/api/assets/${trashed.id}`, { name: "Back" })).statusCode).toBe(404);

      const asset = await prisma.asset.create({ data: { name: "Bore" } });
      await createUser("viewer1", "viewer-password-1", "viewer");
      const viewerCookie = await login(app, "viewer1", "viewer-password-1");
      const res = await patch(`/api/assets/${asset.id}`, { name: "Nope" }, { cookie: viewerCookie });
      expect(res.statusCode).toBe(403);
    });
  });

  describe("PATCH /api/asset-types/:id", () => {
    it("renames and recolours, rejecting bad colours", async () => {
      const type = await prisma.assetType.create({ data: { key: "dam", label: "Dam", color: "#1e40af" } });

      const ok = await patch(`/api/asset-types/${type.id}`, { label: "Dam Wall", color: "#0f766e" });
      expect(ok.statusCode).toBe(200);
      expect(ok.json()).toMatchObject({ label: "Dam Wall", color: "#0f766e", key: "dam" });

      expect((await patch(`/api/asset-types/${type.id}`, { color: "red" })).statusCode).toBe(400);
      expect((await patch(`/api/asset-types/${type.id}`, { label: " " })).statusCode).toBe(400);
    });
  });

  describe("PATCH /api/files/:id", () => {
    it("edits type and description, clearing an empty description", async () => {
      const file = await prisma.fileDocument.create({
        data: {
          relPath: "drawings/plan.pdf",
          fileName: "plan.pdf",
          fileSize: 10,
          modifiedAt: new Date(),
          category: "document",
          description: "draft",
        },
      });

      const res = await patch(`/api/files/${file.id}`, { category: " drawing ", description: "   " });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ category: "drawing", description: null, relPath: "drawings/plan.pdf" });

      const actions = (await prisma.auditLog.findMany()).map((l) => l.action);
      expect(actions).toEqual(expect.arrayContaining(["file.recategorize", "file.describe"]));
    });
  });
});
