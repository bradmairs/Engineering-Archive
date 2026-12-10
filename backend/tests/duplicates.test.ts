import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { login, resetDb } from "./helpers.js";

async function seedCopy(id: string, checksum: string, importedAt: string) {
  return prisma.mediaItem.create({
    data: {
      id,
      relPath: `${id}/photo.jpg`,
      fileName: "photo.jpg",
      kind: "PHOTO",
      fileSize: 100,
      checksum,
      modifiedAt: new Date(),
      importedAt: new Date(importedAt),
    },
  });
}

describe("duplicates", () => {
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
    await seedCopy("a1", "aaa", "2026-01-01");
    await seedCopy("a2", "aaa", "2026-02-01");
    await seedCopy("b1", "bbb", "2026-01-01");
    await seedCopy("b2", "bbb", "2026-02-01");
    await seedCopy("b3", "bbb", "2026-03-01");
    await seedCopy("solo", "ccc", "2026-01-01");
    const tag = await prisma.tag.create({ data: { name: "pump" } });
    await prisma.mediaTag.create({ data: { mediaItemId: "a2", tagId: tag.id } });
  });

  const duplicates = async () =>
    (await app.inject({ method: "GET", url: "/api/media/duplicates", headers: { cookie } })).json();

  it("groups copies oldest-first and includes tags for choosing a keeper", async () => {
    const body = await duplicates();
    expect(body.groups.map((g: { items: { id: string }[] }) => g.items.map((i) => i.id))).toEqual([
      ["b1", "b2", "b3"],
      ["a1", "a2"],
    ]);
    const a2 = body.groups[1].items[1];
    expect(a2.tags.map((t: { tag: { name: string } }) => t.tag.name)).toEqual(["pump"]);
  });

  it("deletes any chosen copies, including the first import, across groups", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/media/bulk-delete",
      headers: { cookie },
      payload: { ids: ["a1", "b1", "b3"] },
    });
    expect(res.json()).toEqual({ count: 3 });

    const body = await duplicates();
    expect(body.groups.map((g: { items: { id: string }[] }) => g.items.map((i) => i.id))).toEqual([]);
    const trashed = await prisma.mediaItem.findMany({ where: { deletedAt: { not: null } }, orderBy: { id: "asc" } });
    expect(trashed.map((i) => i.id)).toEqual(["a1", "b1", "b3"]);
  });
});
