import type { FastifyInstance } from "fastify";
import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { config } from "../src/config.js";
import { prisma } from "../src/db.js";
import { createUser, login, resetDb } from "./helpers.js";

/** Builds a multipart body with text fields first, then one file part. */
function multipart(fields: Record<string, string>, file: { name: string; content: string }) {
  const boundary = "----vitestboundary";
  const parts = Object.entries(fields).map(
    ([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
  );
  parts.push(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: application/octet-stream\r\n\r\n${file.content}\r\n`,
  );
  return {
    payload: parts.join("") + `--${boundary}--\r\n`,
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
  };
}

describe("POST /api/files/upload", () => {
  let app: FastifyInstance;
  let cookie: string;

  const upload = (fields: Record<string, string>, file: { name: string; content: string }, c = cookie) => {
    const body = multipart(fields, file);
    return app.inject({ method: "POST", url: "/api/files/upload", headers: { ...body.headers, cookie: c }, payload: body.payload });
  };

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

  it("saves into the chosen folder with asset/type/description and marks it reviewed", async () => {
    const asset = await prisma.asset.create({ data: { name: "Hillcrest Reservoir" } });
    const res = await upload(
      { folder: "Hillcrest Reservoir/drawings", assetId: asset.id, category: "drawing", description: "Site plan" },
      { name: "site plan.pdf", content: "%PDF-1.4 test" },
    );
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      relPath: "Hillcrest Reservoir/drawings/site plan.pdf",
      fileName: "site plan.pdf",
      assetId: asset.id,
      category: "drawing",
      description: "Site plan",
      needsReview: false,
    });
    const onDisk = await fs.readFile(path.join(config.filesRoot, "Hillcrest Reservoir/drawings/site plan.pdf"), "utf8");
    expect(onDisk).toBe("%PDF-1.4 test");
  });

  it("defaults to a dated Uploads folder, guesses the type, never overwrites, and waits for review", async () => {
    const first = await upload({}, { name: "report.xlsx", content: "one" });
    const second = await upload({}, { name: "report.xlsx", content: "two" });
    const today = new Date().toISOString().slice(0, 10);
    expect(first.json()).toMatchObject({ relPath: `Uploads/${today}/report.xlsx`, category: "spreadsheet", needsReview: true });
    expect(second.json().relPath).toBe(`Uploads/${today}/report-2.xlsx`);
    expect(await fs.readFile(path.join(config.filesRoot, first.json().relPath), "utf8")).toBe("one");
  });

  it("File Review renames still never overwrite after sharing the free-name helper", async () => {
    const a = (await upload({ folder: "docs" }, { name: "a.pdf", content: "a" })).json();
    await upload({ folder: "docs" }, { name: "b.pdf", content: "b" });

    const organize = (payload: Record<string, unknown>) =>
      app.inject({ method: "POST", url: `/api/files/${a.id}/organize`, headers: { cookie }, payload });

    const same = await organize({ baseName: "a", folder: "docs" });
    expect(same.statusCode).toBe(200);
    expect(same.json().relPath).toBe("docs/a.pdf");

    const clash = await organize({ baseName: "b", folder: "docs" });
    expect(clash.json().relPath).toBe("docs/b-2.pdf");
    expect(await fs.readFile(path.join(config.filesRoot, "docs/b.pdf"), "utf8")).toBe("b");
    expect(await fs.readFile(path.join(config.filesRoot, "docs/b-2.pdf"), "utf8")).toBe("a");
  });

  it("rejects escaping the files volume, photos, unknown assets and viewers — leaving nothing behind", async () => {
    expect((await upload({ folder: "../outside" }, { name: "x.pdf", content: "x" })).statusCode).toBe(400);
    expect((await upload({}, { name: "photo.jpg", content: "x" })).statusCode).toBe(400);
    expect((await upload({ assetId: "nope" }, { name: "y.pdf", content: "y" })).statusCode).toBe(400);

    await createUser("viewer1", "viewer-password-1", "viewer");
    const viewer = await login(app, "viewer1", "viewer-password-1");
    expect((await upload({}, { name: "z.pdf", content: "z" }, viewer)).statusCode).toBe(403);

    expect(await prisma.fileDocument.count()).toBe(0);
    const leftovers = await fs.readdir(config.filesRoot, { recursive: true, withFileTypes: true });
    expect(leftovers.filter((e) => e.isFile())).toEqual([]);
  });
});
