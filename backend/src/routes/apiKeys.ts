import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
import { API_KEY_SCOPES, type ApiKeyScope, generateApiKey, hashApiKey, keyDisplayPrefix } from "../services/apiKeyAuth.js";

interface CreateBody {
  label: string;
  scopes: ApiKeyScope[];
}

export default async function apiKeyRoutes(app: FastifyInstance) {
  app.get("/api/api-keys", async () => {
    const keys = await prisma.apiKey.findMany({ orderBy: { createdAt: "desc" } });
    return keys.map(({ keyHash: _keyHash, ...rest }) => rest);
  });

  app.post<{ Body: CreateBody }>("/api/api-keys", async (req, reply) => {
    const label = typeof req.body.label === "string" ? req.body.label.trim() : "";
    const scopes = Array.isArray(req.body.scopes) ? [...new Set(req.body.scopes)] : [];
    if (!label || !scopes.length) {
      return reply.code(400).send({ error: "label and at least one scope are required" });
    }
    if (scopes.some((s) => !API_KEY_SCOPES.includes(s))) {
      return reply.code(400).send({ error: "scopes can only be 'read', 'write' and 'sync'" });
    }

    const raw = generateApiKey();
    const key = await prisma.apiKey.create({
      data: {
        label,
        keyHash: hashApiKey(raw),
        keyPrefix: keyDisplayPrefix(raw),
        scopes: scopes.join(","),
      },
    });

    await logAction(req, "api-key.create", "ApiKey", key.id, { label, scopes: key.scopes });

    // The raw key is only ever shown here, at creation time.
    return reply.code(201).send({ ...key, keyHash: undefined, key: raw });
  });

  app.delete<{ Params: { id: string } }>("/api/api-keys/:id", async (req, reply) => {
    const key = await prisma.apiKey.findUnique({ where: { id: req.params.id } });
    if (!key) return reply.code(404).send({ error: "not found" });
    await prisma.apiKey.update({ where: { id: req.params.id }, data: { revokedAt: new Date() } });
    await logAction(req, "api-key.revoke", "ApiKey", key.id, { label: key.label });
    return reply.code(204).send();
  });
}
