import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
import { hashPassword } from "../services/passwordAuth.js";

type Role = "admin" | "viewer";

function isValidRole(role: unknown): role is Role {
  return role === "admin" || role === "viewer";
}

async function countAdmins(excludingId?: string): Promise<number> {
  return prisma.user.count({ where: { role: "admin", id: excludingId ? { not: excludingId } : undefined } });
}

export default async function userRoutes(app: FastifyInstance) {
  app.get("/api/users", async () =>
    prisma.user.findMany({
      select: { id: true, username: true, role: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    }),
  );

  app.post<{ Body: { username?: string; password?: string; role?: string } }>(
    "/api/users",
    async (req, reply) => {
      const username = req.body?.username?.trim();
      const { password } = req.body ?? {};
      // Default to the least-privileged role — an admin who wants a peer
      // admin has to say so explicitly.
      const role = req.body?.role ?? "viewer";
      if (!username || !password) {
        reply.code(400).send({ error: "Username and password required" });
        return;
      }
      if (password.length < 8) {
        reply.code(400).send({ error: "Password must be at least 8 characters" });
        return;
      }
      if (!isValidRole(role)) {
        reply.code(400).send({ error: "role must be 'admin' or 'viewer'" });
        return;
      }

      const existing = await prisma.user.findUnique({ where: { username } });
      if (existing) {
        reply.code(409).send({ error: "That username is already taken" });
        return;
      }

      const passwordHash = await hashPassword(password);
      const user = await prisma.user.create({ data: { username, passwordHash, role } });
      await logAction(req, "user.create", "User", user.id, { username, role });

      reply.code(201);
      return { id: user.id, username: user.username, role: user.role, createdAt: user.createdAt };
    },
  );

  app.patch<{ Params: { id: string }; Body: { role?: string } }>(
    "/api/users/:id/role",
    async (req, reply) => {
      const { role } = req.body ?? {};
      if (!isValidRole(role)) {
        reply.code(400).send({ error: "role must be 'admin' or 'viewer'" });
        return;
      }
      if (req.params.id === req.user!.id) {
        reply.code(400).send({ error: "You can't change your own role while signed in as it" });
        return;
      }

      const target = await prisma.user.findUnique({ where: { id: req.params.id } });
      if (!target) {
        reply.code(404).send({ error: "not found" });
        return;
      }

      if (target.role === "admin" && role === "viewer" && (await countAdmins(target.id)) === 0) {
        reply.code(400).send({ error: "Can't demote the only remaining admin" });
        return;
      }

      const updated = await prisma.user.update({ where: { id: target.id }, data: { role } });
      await logAction(req, "user.update-role", "User", target.id, { username: target.username, role });
      return { id: updated.id, username: updated.username, role: updated.role, createdAt: updated.createdAt };
    },
  );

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

    if (target.role === "admin" && (await countAdmins(target.id)) === 0) {
      reply.code(400).send({ error: "Can't delete the only remaining admin" });
      return;
    }

    await prisma.user.delete({ where: { id: target.id } }); // cascades that user's sessions
    await logAction(req, "user.delete", "User", target.id, { username: target.username });
    reply.code(204).send();
  });
}
