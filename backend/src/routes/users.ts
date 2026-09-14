import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
import { hashPassword } from "../services/passwordAuth.js";

export default async function userRoutes(app: FastifyInstance) {
  app.get("/api/users", async () =>
    prisma.user.findMany({ select: { id: true, username: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
  );

  app.post<{ Body: { username?: string; password?: string } }>("/api/users", async (req, reply) => {
    const username = req.body?.username?.trim();
    const { password } = req.body ?? {};
    if (!username || !password) {
      reply.code(400).send({ error: "Username and password required" });
      return;
    }
    if (password.length < 8) {
      reply.code(400).send({ error: "Password must be at least 8 characters" });
      return;
    }

    const existing = await prisma.user.findUnique({ where: { username } });
    if (existing) {
      reply.code(409).send({ error: "That username is already taken" });
      return;
    }

    const passwordHash = await hashPassword(password);
    const user = await prisma.user.create({ data: { username, passwordHash } });
    await logAction(req, "user.create", "User", user.id, { username });

    reply.code(201);
    return { id: user.id, username: user.username, createdAt: user.createdAt };
  });

  app.delete<{ Params: { id: string } }>("/api/users/:id", async (req, reply) => {
    if (req.params.id === req.user!.id) {
      reply.code(400).send({ error: "You can't delete your own login while signed in as it" });
      return;
    }

    const totalUsers = await prisma.user.count();
    if (totalUsers <= 1) {
      reply.code(400).send({ error: "Can't delete the only remaining login" });
      return;
    }

    const target = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!target) {
      reply.code(404).send({ error: "not found" });
      return;
    }

    await prisma.user.delete({ where: { id: target.id } }); // cascades that user's sessions
    await logAction(req, "user.delete", "User", target.id, { username: target.username });
    reply.code(204).send();
  });
}
