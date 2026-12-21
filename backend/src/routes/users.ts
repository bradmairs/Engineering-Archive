import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
import { hashPassword } from "../services/passwordAuth.js";

type Role = "admin" | "viewer";

function isValidRole(role: unknown): role is Role {
  return role === "admin" || role === "viewer";
}


export default async function userRoutes(app: FastifyInstance) {
  app.get("/api/users", async () =>
    prisma.user.findMany({
      select: { id: true, username: true, role: true, createdAt: true, totpEnabled: true },
      orderBy: { createdAt: "asc" },
    }),
  );

  app.post<{ Body: { username?: string; password?: string; role?: string } }>(
    "/api/users",
    async (req, reply) => {
      const username = typeof req.body.username === "string" ? req.body.username.trim() : "";
      const password = typeof req.body.password === "string" ? req.body.password : "";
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

      // The "is there another admin?" check and the write must be ONE
      // statement. As separate count-then-update steps, two admins demoting
      // each other at the same moment both saw "the other one is still an
      // admin", both succeeded, and the instance was left with zero admins
      // (reproduced 57/60 times). A single UPDATE is atomic under SQLite's
      // write lock, so the second one sees the first one's effect.
      const changed = await prisma.$executeRaw`
        UPDATE "User" SET "role" = ${role}
        WHERE "id" = ${target.id}
          AND (${role} = 'admin'
               OR "role" != 'admin'
               OR (SELECT COUNT(*) FROM "User" WHERE "role" = 'admin' AND "id" != ${target.id}) > 0)`;
      if (changed === 0) {
        reply.code(400).send({ error: "Can't demote the only remaining admin" });
        return;
      }

      const updated = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
      await logAction(req, "user.update-role", "User", target.id, { username: target.username, role });
      return { id: updated.id, username: updated.username, role: updated.role, createdAt: updated.createdAt };
    },
  );

  /** For someone locked out of their authenticator app with no recovery codes left. Signs them out everywhere too. */
  app.post<{ Params: { id: string } }>("/api/users/:id/reset-2fa", async (req, reply) => {
    if (req.params.id === req.user!.id) return reply.code(400).send({ error: "Turn off your own two-factor authentication on the Account page" });
    const target = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!target) return reply.code(404).send({ error: "not found" });
    await prisma.user.update({
      where: { id: target.id },
      data: { totpSecret: null, totpEnabled: false, recoveryCodes: { deleteMany: {} }, sessions: { deleteMany: {} } },
    });
    await logAction(req, "user.reset-2fa", "User", target.id, { username: target.username });
    return reply.code(204).send();
  });

  app.delete<{ Params: { id: string } }>("/api/users/:id", async (req, reply) => {
    if (req.params.id === req.user!.id) {
      reply.code(400).send({ error: "You can't delete your own login while signed in as it" });
      return;
    }

    const target = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!target) {
      reply.code(404).send({ error: "not found" });
      return;
    }

    // Same reasoning as the role change: the guards and the delete are one
    // atomic statement, so concurrent deletes/demotions can't jointly leave
    // zero admins (or zero logins). Sessions cascade via the FK.
    const deleted = await prisma.$executeRaw`
      DELETE FROM "User"
      WHERE "id" = ${target.id}
        AND (SELECT COUNT(*) FROM "User") > 1
        AND ("role" != 'admin'
             OR (SELECT COUNT(*) FROM "User" WHERE "role" = 'admin' AND "id" != ${target.id}) > 0)`;
    if (deleted === 0) {
      const totalUsers = await prisma.user.count();
      reply
        .code(400)
        .send({ error: totalUsers <= 1 ? "Can't delete the only remaining login" : "Can't delete the only remaining admin" });
      return;
    }
    await logAction(req, "user.delete", "User", target.id, { username: target.username });
    reply.code(204).send();
  });
}
