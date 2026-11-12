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
  await prisma.defect.deleteMany();
  await prisma.standardsDocumentPage.deleteMany();
  await prisma.notificationState.deleteMany();
  await prisma.twoFactorChallenge.deleteMany();
  await prisma.session.deleteMany();
  await prisma.apiKey.deleteMany();
  await prisma.mediaTag.deleteMany();
  await prisma.tag.deleteMany();
  await prisma.standardsDocument.deleteMany();
  await prisma.standardsProfile.deleteMany();
  await prisma.shareLink.deleteMany();
  await prisma.siteVisitReport.deleteMany();
  await prisma.mediaItem.deleteMany();
  await prisma.fileDocument.deleteMany();
  await prisma.savedSearch.deleteMany();
  await prisma.scanRun.deleteMany();
  await prisma.geocodeCache.deleteMany();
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

/** Builds a multipart/form-data body for app.inject() (fields first or last, as the browser would). */
export function multipart(
  parts: ({ name: string; value: string } | { name: string; filename: string; content: Buffer; type?: string })[],
): { payload: Buffer; headers: Record<string, string> } {
  const boundary = `----vitest${Math.random().toString(16).slice(2)}`;
  const chunks: Buffer[] = [];
  for (const p of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`));
    if ("filename" in p) {
      chunks.push(
        Buffer.from(
          `Content-Disposition: form-data; name="${p.name}"; filename="${p.filename}"\r\nContent-Type: ${p.type ?? "application/octet-stream"}\r\n\r\n`,
        ),
      );
      chunks.push(p.content, Buffer.from("\r\n"));
    } else {
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="${p.name}"\r\n\r\n${p.value}\r\n`));
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}
