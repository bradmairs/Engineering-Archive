import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createUser, login, resetDb } from "./helpers.js";

const ADMIN_USERNAME = "admin";
const ADMIN_PASSWORD = "test-admin-password-1";

describe("auth", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({ logger: false });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDb();
  });

  it("rejects a missing username/password with 400", async () => {
    const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: {} });
    expect(res.statusCode).toBe(400);
  });

  it("rejects a wrong password with 401 and never leaks whether the username exists", async () => {
    const wrongPassword = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: ADMIN_USERNAME, password: "not-the-password" },
    });
    const unknownUser = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "nobody", password: "whatever" },
    });
    expect(wrongPassword.statusCode).toBe(401);
    expect(unknownUser.statusCode).toBe(401);
    expect(wrongPassword.json()).toEqual(unknownUser.json());
  });

  it("logs in with the bootstrapped admin and sets a session cookie", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ username: ADMIN_USERNAME, role: "admin" });
    expect(res.headers["set-cookie"]).toBeDefined();
  });

  it("GET /api/auth/me reflects the logged-in user, and 401s with no cookie", async () => {
    const anon = await app.inject({ method: "GET", url: "/api/auth/me" });
    expect(anon.statusCode).toBe(401);

    const cookie = await login(app, ADMIN_USERNAME, ADMIN_PASSWORD);
    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toEqual({ username: ADMIN_USERNAME, role: "admin" });
  });

  it("logout clears the session — a later request with the same cookie is unauthenticated", async () => {
    const cookie = await login(app, ADMIN_USERNAME, ADMIN_PASSWORD);
    const logoutRes = await app.inject({ method: "POST", url: "/api/auth/logout", headers: { cookie } });
    expect(logoutRes.statusCode).toBe(204);

    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    expect(me.statusCode).toBe(401);
  });

  it("a viewer can GET a protected route but is blocked (403) from writing to it", async () => {
    await createUser("viewer1", "viewer-password-1", "viewer");
    const cookie = await login(app, "viewer1", "viewer-password-1");

    const get = await app.inject({ method: "GET", url: "/api/assets", headers: { cookie } });
    expect(get.statusCode).toBe(200);

    const post = await app.inject({
      method: "POST",
      url: "/api/assets",
      headers: { cookie },
      payload: { name: "Should be blocked" },
    });
    expect(post.statusCode).toBe(403);
  });

  it("an admin-only route (e.g. listing users) 403s for a viewer and 200s for an admin", async () => {
    await createUser("viewer2", "viewer-password-1", "viewer");
    const viewerCookie = await login(app, "viewer2", "viewer-password-1");
    const adminCookie = await login(app, ADMIN_USERNAME, ADMIN_PASSWORD);

    const asViewer = await app.inject({ method: "GET", url: "/api/users", headers: { cookie: viewerCookie } });
    expect(asViewer.statusCode).toBe(403);

    const asAdmin = await app.inject({ method: "GET", url: "/api/users", headers: { cookie: adminCookie } });
    expect(asAdmin.statusCode).toBe(200);
  });

  it("change-password requires the correct current password and enforces a minimum length", async () => {
    const cookie = await login(app, ADMIN_USERNAME, ADMIN_PASSWORD);

    const wrongCurrent = await app.inject({
      method: "POST",
      url: "/api/auth/change-password",
      headers: { cookie },
      payload: { currentPassword: "nope", newPassword: "a-fine-new-password" },
    });
    expect(wrongCurrent.statusCode).toBe(401);

    const tooShort = await app.inject({
      method: "POST",
      url: "/api/auth/change-password",
      headers: { cookie },
      payload: { currentPassword: ADMIN_PASSWORD, newPassword: "short" },
    });
    expect(tooShort.statusCode).toBe(400);

    const ok = await app.inject({
      method: "POST",
      url: "/api/auth/change-password",
      headers: { cookie },
      payload: { currentPassword: ADMIN_PASSWORD, newPassword: "a-fine-new-password" },
    });
    expect(ok.statusCode).toBe(204);

    // The old password no longer works; the new one does.
    const oldLogin = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
    });
    expect(oldLogin.statusCode).toBe(401);

    const newLogin = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: ADMIN_USERNAME, password: "a-fine-new-password" },
    });
    expect(newLogin.statusCode).toBe(200);
  });
});
