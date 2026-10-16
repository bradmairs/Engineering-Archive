import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import {
  SESSION_COOKIE,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  requireAuth,
  sessionCookieOptions,
  verifyPassword,
} from "../services/passwordAuth.js";

/**
 * Records a login attempt to the audit log. Separate from services/audit.ts's
 * logAction() because that reads request.user, which doesn't exist yet at
 * login time — the "who" here is the *attempted* username, not an
 * authenticated identity, and for a failed attempt it may not correspond to
 * a real account at all. Best-effort so a logging failure never blocks login.
 */
async function logLoginAttempt(success: boolean, attemptedUsername: string, ip: string, userId: string | null) {
  await prisma.auditLog
    .create({
      data: {
        userId,
        username: attemptedUsername,
        action: success ? "auth.login-success" : "auth.login-failed",
        targetType: "User",
        targetId: userId,
        detail: JSON.stringify({ ip }),
      },
    })
    .catch(() => undefined);
}

export default async function authRoutes(app: FastifyInstance) {
  app.post<{ Body: { username?: string; password?: string } }>(
    "/api/auth/login",
    // Much tighter than the app-wide default (see server.ts) — this is the
    // actual brute-force defense, keyed by client IP (see TRUST_PROXY_HOPS).
    { config: { rateLimit: { max: config.loginRateLimitMax, timeWindow: config.loginRateLimitWindow } } },
    async (req, reply) => {
      const { username, password } = req.body ?? {};
      if (!username || !password) {
        reply.code(400).send({ error: "Username and password required" });
        return;
      }

      const user = await prisma.user.findUnique({ where: { username } });
      const valid = user ? await verifyPassword(password, user.passwordHash) : false;

      if (!user || !valid) {
        await logLoginAttempt(false, username, req.ip, null);
        reply.code(401).send({ error: "Invalid username or password" });
        return;
      }

      const token = generateSessionToken();
      const expiresAt = new Date(Date.now() + config.sessionTtlDays * 24 * 60 * 60 * 1000);
      await prisma.session.create({
        data: { userId: user.id, tokenHash: hashSessionToken(token), expiresAt },
      });

      await logLoginAttempt(true, username, req.ip, user.id);
      reply.setCookie(SESSION_COOKIE, token, sessionCookieOptions(expiresAt, req));
      return { username: user.username, role: user.role };
    },
  );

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

    return { username: session.user.username, role: session.user.role };
  });

  app.post<{ Body: { currentPassword?: string; newPassword?: string } }>(
    "/api/auth/change-password",
    { preHandler: requireAuth },
    async (req, reply) => {
      const { currentPassword, newPassword } = req.body ?? {};
      if (!currentPassword || !newPassword) {
        reply.code(400).send({ error: "Current and new password required" });
        return;
      }
      if (newPassword.length < 8) {
        reply.code(400).send({ error: "New password must be at least 8 characters" });
        return;
      }

      const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
      if (!(await verifyPassword(currentPassword, user.passwordHash))) {
        reply.code(401).send({ error: "Current password is incorrect" });
        return;
      }

      const passwordHash = await hashPassword(newPassword);
      await prisma.user.update({ where: { id: user.id }, data: { passwordHash } });

      // Rotating the password invalidates every other session — only the
      // one making this request (identified below) is kept signed in.
      const currentRaw = req.cookies[SESSION_COOKIE];
      await prisma.session.deleteMany({
        where: { userId: user.id, tokenHash: { not: currentRaw ? hashSessionToken(currentRaw) : "" } },
      });

      reply.code(204).send();
    },
  );

  app.get("/api/auth/sessions", { preHandler: requireAuth }, async (req) => {
    const currentRaw = req.cookies[SESSION_COOKIE];
    const currentHash = currentRaw ? hashSessionToken(currentRaw) : null;

    const sessions = await prisma.session.findMany({
      where: { userId: req.user!.id, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    });

    return sessions.map((s) => ({
      id: s.id,
      createdAt: s.createdAt,
      expiresAt: s.expiresAt,
      current: s.tokenHash === currentHash,
    }));
  });

  app.delete<{ Params: { id: string } }>(
    "/api/auth/sessions/:id",
    { preHandler: requireAuth },
    async (req, reply) => {
      const session = await prisma.session.findUnique({ where: { id: req.params.id } });
      if (!session || session.userId !== req.user!.id) {
        reply.code(404).send({ error: "Session not found" });
        return;
      }

      await prisma.session.delete({ where: { id: session.id } });

      // Revoking the session you're currently using should also log this
      // browser out — clear its cookie rather than leaving a dead one.
      const currentRaw = req.cookies[SESSION_COOKIE];
      if (currentRaw && hashSessionToken(currentRaw) === session.tokenHash) {
        reply.clearCookie(SESSION_COOKIE, { path: "/" });
      }

      reply.code(204).send();
    },
  );
}
