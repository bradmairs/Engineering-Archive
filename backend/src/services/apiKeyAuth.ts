import { createHash, randomBytes } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { prisma } from "../db.js";

/** "sync" can change everything the archive holds, so it's never implied by the others. */
export const API_KEY_SCOPES = ["read", "write", "sync"] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

/** How stale "last used" may get: a sync downloads hundreds of thumbnails, and each needn't write to the database. */
const LAST_USED_MS = 60_000;

const KEY_PREFIX = "ea_";

export function generateApiKey(): string {
  return KEY_PREFIX + randomBytes(24).toString("hex");
}

export function hashApiKey(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

export function keyDisplayPrefix(raw: string): string {
  return raw.slice(0, KEY_PREFIX.length + 6) + "…";
}

/** Fastify preHandler factory: rejects the request unless X-API-Key carries the given scope. */
export function requireApiKey(scope: ApiKeyScope) {
  return async function (request: FastifyRequest, reply: FastifyReply) {
    const header = request.headers["x-api-key"];
    const raw = Array.isArray(header) ? header[0] : header;

    if (!raw) {
      reply.code(401).send({ error: "Missing X-API-Key header" });
      return;
    }

    const key = await prisma.apiKey.findUnique({ where: { keyHash: hashApiKey(raw) } });
    if (!key || key.revokedAt) {
      reply.code(401).send({ error: "Invalid or revoked API key" });
      return;
    }

    if (!key.scopes.split(",").includes(scope)) {
      reply.code(403).send({ error: `This API key does not have '${scope}' access` });
      return;
    }

    // So the audit log says which key made a change.
    request.user = { id: `key:${key.id}`, username: key.label, role: "api-key" };

    if (key.lastUsedAt && Date.now() - key.lastUsedAt.getTime() < LAST_USED_MS) return;
    prisma.apiKey
      .update({ where: { id: key.id }, data: { lastUsedAt: new Date() } })
      .catch(() => undefined);
  };
}
