import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { totp } from "../src/services/totp.js";
import { login, resetDb } from "./helpers.js";

const ADMIN_USERNAME = "admin";
const ADMIN_PASSWORD = "test-admin-password-1";

/** Runs the full setup→confirm flow via the real routes and returns the secret, so a test can generate valid codes. */
async function enableTotp(app: FastifyInstance, cookie: string): Promise<string> {
  const setup = await app.inject({ method: "POST", url: "/api/auth/2fa/setup", headers: { cookie } });
  expect(setup.statusCode).toBe(200);
  const { secret } = setup.json();

  const enable = await app.inject({
    method: "POST",
    url: "/api/auth/2fa/enable",
    headers: { cookie },
    payload: { code: totp(secret) },
  });
  expect(enable.statusCode).toBe(200);
  return secret;
}

describe("two-factor authentication", () => {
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

  it("status starts disabled, enabling requires a valid code against the setup secret", async () => {
    const cookie = await login(app, ADMIN_USERNAME, ADMIN_PASSWORD);

    const before = await app.inject({ method: "GET", url: "/api/auth/2fa/status", headers: { cookie } });
    expect(before.json()).toMatchObject({ enabled: false });

    const setup = await app.inject({ method: "POST", url: "/api/auth/2fa/setup", headers: { cookie } });
    expect(setup.statusCode).toBe(200);
    const { secret, otpauthUrl } = setup.json();
    expect(otpauthUrl).toContain("otpauth://totp/");

    const wrongCode = await app.inject({
      method: "POST",
      url: "/api/auth/2fa/enable",
      headers: { cookie },
      payload: { code: "000000" },
    });
    expect(wrongCode.statusCode).toBe(400);

    const rightCode = await app.inject({
      method: "POST",
      url: "/api/auth/2fa/enable",
      headers: { cookie },
      payload: { code: totp(secret) },
    });
    expect(rightCode.statusCode).toBe(200);

    const after = await app.inject({ method: "GET", url: "/api/auth/2fa/status", headers: { cookie } });
    expect(after.json()).toMatchObject({ enabled: true, recoveryCodesLeft: 10 });
  });

  it("once enabled, login returns a challenge instead of a session — and the password alone never sets a session cookie", async () => {
    const cookie = await login(app, ADMIN_USERNAME, ADMIN_PASSWORD);
    await enableTotp(app, cookie);

    const res = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ requiresTotp: true });
    expect(res.json().challengeToken).toBeTypeOf("string");
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("verify-totp with the right code completes the login and sets a session cookie", async () => {
    const adminCookie = await login(app, ADMIN_USERNAME, ADMIN_PASSWORD);
    const secret = await enableTotp(app, adminCookie);

    const loginRes = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
    });
    const { challengeToken } = loginRes.json();

    const verifyRes = await app.inject({
      method: "POST",
      url: "/api/auth/login/verify-totp",
      payload: { challengeToken, code: totp(secret) },
    });
    expect(verifyRes.statusCode).toBe(200);
    expect(verifyRes.json()).toEqual({ username: ADMIN_USERNAME, role: "admin" });
    expect(verifyRes.headers["set-cookie"]).toBeDefined();
  });

  it("verify-totp rejects a wrong code and does not consume the challenge", async () => {
    const adminCookie = await login(app, ADMIN_USERNAME, ADMIN_PASSWORD);
    const secret = await enableTotp(app, adminCookie);

    const loginRes = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
    });
    const { challengeToken } = loginRes.json();

    const wrong = await app.inject({
      method: "POST",
      url: "/api/auth/login/verify-totp",
      payload: { challengeToken, code: "000000" },
    });
    expect(wrong.statusCode).toBe(401);

    // The challenge is still good — a wrong attempt doesn't burn it, so a
    // mistyped code doesn't force the user back to the password step.
    const right = await app.inject({
      method: "POST",
      url: "/api/auth/login/verify-totp",
      payload: { challengeToken, code: totp(secret) },
    });
    expect(right.statusCode).toBe(200);
  });

  it("verify-totp is one-time use — the same challenge can't be redeemed twice", async () => {
    const adminCookie = await login(app, ADMIN_USERNAME, ADMIN_PASSWORD);
    const secret = await enableTotp(app, adminCookie);

    const loginRes = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
    });
    const { challengeToken } = loginRes.json();
    const code = totp(secret);

    const first = await app.inject({
      method: "POST",
      url: "/api/auth/login/verify-totp",
      payload: { challengeToken, code },
    });
    expect(first.statusCode).toBe(200);

    const second = await app.inject({
      method: "POST",
      url: "/api/auth/login/verify-totp",
      payload: { challengeToken, code },
    });
    expect(second.statusCode).toBe(401);
  });

  it("verify-totp rejects an expired challenge", async () => {
    const adminCookie = await login(app, ADMIN_USERNAME, ADMIN_PASSWORD);
    const secret = await enableTotp(app, adminCookie);

    const loginRes = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
    });
    const { challengeToken } = loginRes.json();

    // Simulate the 5-minute challenge window having already passed.
    await prisma.twoFactorChallenge.updateMany({
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const res = await app.inject({
      method: "POST",
      url: "/api/auth/login/verify-totp",
      payload: { challengeToken, code: totp(secret) },
    });
    expect(res.statusCode).toBe(401);
  });

  it("disabling requires the current password, and a disabled account logs in with password alone again", async () => {
    const cookie = await login(app, ADMIN_USERNAME, ADMIN_PASSWORD);
    await enableTotp(app, cookie);

    const wrongPassword = await app.inject({
      method: "POST",
      url: "/api/auth/2fa/disable",
      headers: { cookie },
      payload: { password: "not-the-password" },
    });
    expect(wrongPassword.statusCode).toBe(401);

    const ok = await app.inject({
      method: "POST",
      url: "/api/auth/2fa/disable",
      headers: { cookie },
      payload: { password: ADMIN_PASSWORD },
    });
    expect(ok.statusCode).toBe(204);

    const loginRes = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
    });
    expect(loginRes.statusCode).toBe(200);
    expect(loginRes.json()).toEqual({ username: ADMIN_USERNAME, role: "admin" });
  });

  it("a viewer can enable their own 2FA (account self-management isn't admin-gated)", async () => {
    const { createUser } = await import("./helpers.js");
    await createUser("viewer1", "viewer-password-1", "viewer");
    const viewerCookie = await login(app, "viewer1", "viewer-password-1");

    const setup = await app.inject({ method: "POST", url: "/api/auth/2fa/setup", headers: { cookie: viewerCookie } });
    expect(setup.statusCode).toBe(200);
  });
});
