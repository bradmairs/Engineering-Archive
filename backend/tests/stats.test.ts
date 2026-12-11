import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { login, resetDb } from "./helpers.js";

describe("dashboard stats", () => {
  let app: FastifyInstance;
  let cookie: string;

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

  const media = (id: string, importedAt: Date, thumbnailPath: string | null = `${id}.thumb.jpg`) =>
    prisma.mediaItem.create({ data: { id, relPath: `${id}.jpg`, fileName: `${id}.jpg`, kind: "PHOTO", fileSize: 1, modifiedAt: importedAt, importedAt, thumbnailPath } });

  it("counts what was added per day in the viewer's time zone, with the latest items", async () => {
    const now = new Date();
    await media("today", now);
    await media("old", new Date(now.getTime() - 40 * 86_400_000));
    await media("noThumb", new Date(now.getTime() - 60_000), null);
    await prisma.drawing.create({ data: { title: "Plan", drawingNumber: "D-1" } });
    await prisma.fileDocument.create({ data: { relPath: "a.pdf", fileName: "a.pdf", fileSize: 1, modifiedAt: now } });

    const res = await app.inject({ method: "GET", url: "/api/stats/activity?days=30&tzOffset=0", headers: { cookie } });
    const body = res.json();
    expect(body.days).toHaveLength(30);
    const today = body.days[29];
    expect(today).toMatchObject({ date: now.toISOString().slice(0, 10), files: 1, drawings: 1 });
    expect(body.days.reduce((n: number, d: { media: number }) => n + d.media, 0)).toBe(2);
    // Only items with a thumbnail make the photo strip.
    expect(body.recentMedia.map((m: { id: string }) => m.id)).toEqual(["today", "old"]);
    expect(body.recentDrawings[0]).toMatchObject({ title: "Plan", drawingNumber: "D-1" });

    const stats = (await app.inject({ method: "GET", url: "/api/stats", headers: { cookie } })).json();
    expect(stats).toMatchObject({ totalDrawings: 1, totalDrawingSets: 0 });
  });

  it("puts an import on the viewer's local day, not the UTC one", async () => {
    // 23:30 UTC yesterday is 09:30 today in Melbourne (UTC+10, getTimezoneOffset() = -600).
    const todayUtc = new Date().toISOString().slice(0, 10);
    const lateUtc = new Date(Date.parse(`${todayUtc}T00:00:00Z`) - 30 * 60_000);
    await media("late", lateUtc);
    const melb = (await app.inject({ method: "GET", url: "/api/stats/activity?tzOffset=-600", headers: { cookie } })).json();
    const utc = (await app.inject({ method: "GET", url: "/api/stats/activity?tzOffset=0", headers: { cookie } })).json();
    const dayOf = (body: { days: { date: string; media: number }[] }) => body.days.find((d) => d.media === 1)?.date;
    expect(dayOf(utc)).toBe(lateUtc.toISOString().slice(0, 10));
    expect(dayOf(melb)).toBe(new Date(lateUtc.getTime() + 600 * 60_000).toISOString().slice(0, 10));
  });
});
