import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { FastifyReply, FastifyRequest } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";

const scrypt = promisify(scryptCb);

export const SESSION_COOKIE = "ea_session";

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  return `${salt}:${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hashHex] = stored.split(":");
  if (!salt || !hashHex) return false;
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  const storedBuf = Buffer.from(hashHex, "hex");
  return storedBuf.length === derived.length && timingSafeEqual(derived, storedBuf);
}

export function generateSessionToken(): string {
  return randomBytes(32).toString("hex");
}

export function hashSessionToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

export function sessionCookieOptions(expiresAt: Date, request: FastifyRequest) {
  return {
    path: "/",
    httpOnly: true,
    sameSite: "lax" as const,
    secure: config.cookieSecure === "auto" ? request.protocol === "https" : config.cookieSecure,
    expires: expiresAt,
  };
}

/** Fastify preHandler: rejects the request unless a valid session cookie is present. */
export async function requireAuth(request: FastifyRequest, reply: FastifyReply) {
  const raw = request.cookies[SESSION_COOKIE];
  if (!raw) {
    reply.code(401).send({ error: "Not authenticated" });
    return;
  }

  const session = await prisma.session.findUnique({
    where: { tokenHash: hashSessionToken(raw) },
    include: { user: true },
  });

  if (!session || session.expiresAt < new Date()) {
    reply.code(401).send({ error: "Session expired" });
    return;
  }

  request.user = { id: session.user.id, username: session.user.username, role: session.user.role };
}

/**
 * Fastify preHandler: rejects the request unless the authenticated user has
 * the "admin" role. Must run after requireAuth (relies on request.user).
 */
export async function requireAdmin(request: FastifyRequest, reply: FastifyReply) {
  if (request.user?.role !== "admin") {
    reply.code(403).send({ error: "This action requires an admin account" });
  }
}

/**
 * Fastify preHandler: blocks every non-GET request from a "viewer" — the
 * single blanket rule that makes viewer accounts read-only, rather than
 * hand-checking role in every mutating route. Must run after requireAuth.
 */
export async function blockViewerWrites(request: FastifyRequest, reply: FastifyReply) {
  if (request.method !== "GET" && request.user?.role !== "admin") {
    reply.code(403).send({ error: "Your account is read-only" });
  }
}
