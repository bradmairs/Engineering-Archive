import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { login, resetDb } from "./helpers.js";

const ADMIN_USERNAME = "admin";
const ADMIN_PASSWORD = "test-admin-password-1";

const VALID_RULES = `- id: min-cover-road
  parameter: min_cover_m.road
  value: 0.6
  title: Minimum cover under roads
  document: AS 3500.3
  clause: "3.4.2"
  verified: true
  note: null`;

describe("standards", () => {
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
    adminCookie = await login(app, ADMIN_USERNAME, ADMIN_PASSWORD);
  });

  it("creates a profile with valid rules and reports the correct rule count on the list", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/api/standards",
      headers: { cookie: adminCookie },
      payload: { slug: "test-profile", name: "Test Profile", rulesYaml: VALID_RULES },
    });
    expect(create.statusCode).toBe(201);

    const list = await app.inject({ method: "GET", url: "/api/standards", headers: { cookie: adminCookie } });
    const item = list.json().items.find((p: { slug: string }) => p.slug === "test-profile");
    expect(item.rulesValid).toBe(true);
    expect(item.ruleCount).toBe(1);
  });

  it("rejects rules text that isn't a YAML/JSON list", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/standards",
      headers: { cookie: adminCookie },
      payload: { slug: "bad-profile", name: "Bad", rulesYaml: "not: a\n  list" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects a rule missing a required field", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/standards",
      headers: { cookie: adminCookie },
      payload: { slug: "bad-profile-2", name: "Bad2", rulesYaml: "- foo: bar" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects a duplicate slug with 409", async () => {
    const first = await app.inject({
      method: "POST",
      url: "/api/standards",
      headers: { cookie: adminCookie },
      payload: { slug: "dup-profile", name: "First" },
    });
    expect(first.statusCode).toBe(201);

    const second = await app.inject({
      method: "POST",
      url: "/api/standards",
      headers: { cookie: adminCookie },
      payload: { slug: "dup-profile", name: "Second" },
    });
    expect(second.statusCode).toBe(409);
  });

  it("the external API returns the full rule set for a slug, with id/extends matching the Reviewer contract", async () => {
    await app.inject({
      method: "POST",
      url: "/api/standards",
      headers: { cookie: adminCookie },
      payload: { slug: "ext-profile", name: "External Profile", description: "desc", rulesYaml: VALID_RULES },
    });

    const keyRes = await app.inject({
      method: "POST",
      url: "/api/api-keys",
      headers: { cookie: adminCookie },
      payload: { label: "test key", scopes: ["read"] },
    });
    expect(keyRes.statusCode).toBe(201);
    const apiKey = keyRes.json().key as string;

    const res = await app.inject({
      method: "GET",
      url: "/api/external/standards/ext-profile",
      headers: { "x-api-key": apiKey },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      id: "ext-profile",
      name: "External Profile",
      description: "desc",
      extends: null,
      abstract: false,
    });
    expect(body.rules).toHaveLength(1);
    expect(body.rules[0]).toMatchObject({ id: "min-cover-road", parameter: "min_cover_m.road", value: 0.6 });
  });

  it("the external API rejects requests with no API key", async () => {
    const res = await app.inject({ method: "GET", url: "/api/external/standards" });
    expect(res.statusCode).toBe(401);
  });
});
