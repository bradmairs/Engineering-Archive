import type { FastifyInstance } from "fastify";
import { prisma } from "../src/db.js";
import { ensureAdminUser } from "../src/services/bootstrapAdmin.js";
import { hashPassword } from "../src/services/passwordAuth.js";

const silentLog = { info: () => undefined, warn: () => undefined };

/**
 * Wipes every table and re-seeds the bootstrap admin (from
 * ADMIN_USERNAME/ADMIN_PASSWORD, set in vitest.config.ts) — called between
 * tests so each one starts from the same known-empty state instead of
 * tearing down and rebuilding the whole Fastify app per test.
 */
export async function resetDb() {
  await prisma.auditLog.deleteMany();
  await prisma.twoFactorChallenge.deleteMany();
  await prisma.session.deleteMany();
  await prisma.alert.deleteMany();
  await prisma.apiKey.deleteMany();
  await prisma.mediaTag.deleteMany();
  await prisma.tag.deleteMany();
  await prisma.noteLink.deleteMany();
  await prisma.drawing.deleteMany();
  await prisma.drawingSet.deleteMany();
  await prisma.shareLink.deleteMany();
  await prisma.siteVisitReport.deleteMany();
  await prisma.mediaItem.deleteMany();
  await prisma.fileDocument.deleteMany();
  await prisma.savedSearch.deleteMany();
  await prisma.scanRun.deleteMany();
  await prisma.geocodeCache.deleteMany();
  await prisma.inspection.deleteMany();
  await prisma.asset.deleteMany();
  await prisma.assetType.deleteMany();
  await prisma.user.deleteMany();

  await ensureAdminUser(silentLog);
}

export async function createUser(username: string, password: string, role: "admin" | "viewer" = "viewer") {
  const passwordHash = await hashPassword(password);
  return prisma.user.create({ data: { username, passwordHash, role } });
}

/** Logs in via the real route and returns the session cookie header for reuse in further inject() calls. */
export async function login(app: FastifyInstance, username: string, password: string): Promise<string> {
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username, password } });
  if (res.statusCode !== 200) {
    throw new Error(`login as "${username}" failed: ${res.statusCode} ${res.body}`);
  }
  const setCookie = res.headers["set-cookie"];
  const cookieHeader = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  const cookie = cookieHeader?.split(";")[0];
  if (!cookie) throw new Error("login succeeded but no session cookie was set");
  return cookie;
}
