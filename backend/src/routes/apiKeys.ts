import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { generateApiKey, hashApiKey, keyDisplayPrefix } from "../services/apiKeyAuth.js";

interface CreateBody {
  label: string;
  scopes: ("read" | "write")[];
}

export default async function apiKeyRoutes(app: FastifyInstance) {
  app.get("/api/api-keys", async () => {
    const keys = await prisma.apiKey.findMany({ orderBy: { createdAt: "desc" } });
    return keys.map(({ keyHash: _keyHash, ...rest }) => rest);
  });

  app.post<{ Body: CreateBody }>("/api/api-keys", async (req, reply) => {
    const { label, scopes } = req.body;
    if (!label || !scopes?.length) {
      return reply.code(400).send({ error: "label and at least one scope are required" });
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

    // The raw key is only ever shown here, at creation time.
    return reply.code(201).send({ ...key, keyHash: undefined, key: raw });
  });

  app.delete<{ Params: { id: string } }>("/api/api-keys/:id", async (req, reply) => {
    const key = await prisma.apiKey.findUnique({ where: { id: req.params.id } });
    if (!key) return reply.code(404).send({ error: "not found" });
    await prisma.apiKey.update({ where: { id: req.params.id }, data: { revokedAt: new Date() } });
    return reply.code(204).send();
  });
}
