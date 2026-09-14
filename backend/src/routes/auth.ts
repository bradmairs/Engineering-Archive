import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import {
  SESSION_COOKIE,
  generateSessionToken,
  hashSessionToken,
  sessionCookieOptions,
  verifyPassword,
} from "../services/passwordAuth.js";

export default async function authRoutes(app: FastifyInstance) {
  app.post<{ Body: { username?: string; password?: string } }>("/api/auth/login", async (req, reply) => {
    const { username, password } = req.body ?? {};
    if (!username || !password) {
      reply.code(400).send({ error: "Username and password required" });
      return;
    }

    const user = await prisma.user.findUnique({ where: { username } });
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      reply.code(401).send({ error: "Invalid username or password" });
      return;
    }

    const token = generateSessionToken();
    const expiresAt = new Date(Date.now() + config.sessionTtlDays * 24 * 60 * 60 * 1000);
    await prisma.session.create({
      data: { userId: user.id, tokenHash: hashSessionToken(token), expiresAt },
    });

    reply.setCookie(SESSION_COOKIE, token, sessionCookieOptions(expiresAt));
    return { username: user.username };
  });

  app.post("/api/auth/logout", async (req, reply) => {
    const raw = req.cookies[SESSION_COOKIE];
    if (raw) {
      await prisma.session.deleteMany({ where: { tokenHash: hashSessionToken(raw) } }).catch(() => undefined);
    }
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    reply.code(204).send();
  });

  app.get("/api/auth/me", async (req, reply) => {
    const raw = req.cookies[SESSION_COOKIE];
    if (!raw) {
      reply.code(401).send({ error: "Not authenticated" });
      return;
    }

    const session = await prisma.session.findUnique({
      where: { tokenHash: hashSessionToken(raw) },
      include: { user: true },
    });

    if (!session || session.expiresAt < new Date()) {
      reply.code(401).send({ error: "Not authenticated" });
      return;
    }

    return { username: session.user.username };
  });
}
