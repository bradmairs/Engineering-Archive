import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
import {
  SESSION_COOKIE,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  requireAuth,
  sessionCookieOptions,
  verifyPassword,
} from "../services/passwordAuth.js";
import { newRecoveryCodes, recoveryCodesLeft, useRecoveryCode } from "../services/recoveryCodes.js";
import { generateSecret, otpauthUrl, verifyTotp } from "../services/totp.js";

// How long a "password verified, waiting on the TOTP code" challenge from
// POST /api/auth/login stays redeemable — generous enough to type a code
// from an authenticator app, short enough that a stolen challengeToken
// isn't useful for long.
const TWO_FACTOR_CHALLENGE_TTL_MS = 5 * 60 * 1000;

/**
 * Records a login attempt to the audit log. Separate from services/audit.ts's
 * logAction() because that reads request.user, which doesn't exist yet at
 * login time — the "who" here is the *attempted* username, not an
 * authenticated identity, and for a failed attempt it may not correspond to
 * a real account at all. Best-effort so a logging failure never blocks login.
 */
async function logLoginAttempt(
  success: boolean,
  attemptedUsername: string,
  ip: string,
  userId: string | null,
  action?: string,
) {
  await prisma.auditLog
    .create({
      data: {
        userId,
        username: attemptedUsername,
        action: action ?? (success ? "auth.login-success" : "auth.login-failed"),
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
      if (!username || !password || typeof username !== "string" || typeof password !== "string") {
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

      if (user.totpEnabled) {
        // Password is correct, but a second factor is required — issue a
        // short-lived challenge instead of a real session. Worth its own
        // audit trail entry: a correct password without a matching TOTP
        // code is exactly the signal that someone has the password alone.
        const challengeToken = generateSessionToken();
        const expiresAt = new Date(Date.now() + TWO_FACTOR_CHALLENGE_TTL_MS);
        await prisma.twoFactorChallenge.create({
          data: { userId: user.id, tokenHash: hashSessionToken(challengeToken), expiresAt },
        });
        await logLoginAttempt(true, username, req.ip, user.id, "auth.login-password-ok-2fa-pending");
        return { requiresTotp: true, challengeToken };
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

  app.post<{ Body: { challengeToken?: string; code?: string } }>(
    "/api/auth/login/verify-totp",
    // Same tight limit as the password step — this is the only thing
    // standing between a stolen password and a session, so it needs the
    // same brute-force defense.
    { config: { rateLimit: { max: config.loginRateLimitMax, timeWindow: config.loginRateLimitWindow } } },
    async (req, reply) => {
      const { challengeToken, code } = req.body ?? {};
      if (!challengeToken || !code || typeof challengeToken !== "string" || typeof code !== "string") {
        reply.code(400).send({ error: "challengeToken and code required" });
        return;
      }

      const challenge = await prisma.twoFactorChallenge.findUnique({
        where: { tokenHash: hashSessionToken(challengeToken) },
        include: { user: true },
      });

      if (!challenge || challenge.expiresAt < new Date()) {
        reply.code(401).send({ error: "This sign-in attempt has expired — log in again" });
        return;
      }

      const { user } = challenge;
      const byApp = !!user.totpSecret && verifyTotp(user.totpSecret, code);
      const byRecovery = !byApp && user.totpEnabled && (await useRecoveryCode(user.id, code));
      if (!byApp && !byRecovery) {
        await logLoginAttempt(false, challenge.user.username, req.ip, challenge.user.id, "auth.totp-failed");
        reply.code(401).send({ error: "Invalid code" });
        return;
      }

      // One-time use — delete the challenge whether or not the rest of this
      // succeeds, so it can never be redeemed twice.
      await prisma.twoFactorChallenge.delete({ where: { id: challenge.id } }).catch(() => undefined);

      const token = generateSessionToken();
      const expiresAt = new Date(Date.now() + config.sessionTtlDays * 24 * 60 * 60 * 1000);
      await prisma.session.create({
        data: { userId: challenge.user.id, tokenHash: hashSessionToken(token), expiresAt },
      });

      await logLoginAttempt(true, user.username, req.ip, user.id, byRecovery ? "auth.login-recovery-code" : undefined);
      reply.setCookie(SESSION_COOKIE, token, sessionCookieOptions(expiresAt, req));
      return { username: challenge.user.username, role: challenge.user.role };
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
      if (!currentPassword || !newPassword || typeof currentPassword !== "string" || typeof newPassword !== "string") {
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

  app.get("/api/auth/2fa/status", { preHandler: requireAuth }, async (req) => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
    return { enabled: user.totpEnabled, recoveryCodesLeft: user.totpEnabled ? await recoveryCodesLeft(user.id) : 0 };
  });

  /** Starts (or restarts) 2FA setup: generates a new secret and returns it plus the otpauth:// URI for an authenticator app. Not enabled until /enable confirms a code generated from it. */
  app.post("/api/auth/2fa/setup", { preHandler: requireAuth }, async (req, reply) => {
    // Restarting setup replaces the secret, i.e. switches 2FA off. While it's
    // on, that takes the password (/disable), or anyone at an unlocked
    // browser could remove it.
    const current = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
    if (current.totpEnabled) {
      return reply.code(400).send({ error: "Two-factor authentication is already on. Turn it off first to set it up again" });
    }
    const secret = generateSecret();
    const user = await prisma.user.update({
      where: { id: req.user!.id },
      data: { totpSecret: secret, totpEnabled: false },
    });
    return { secret, otpauthUrl: otpauthUrl(secret, user.username) };
  });

  app.post<{ Body: { code?: string } }>("/api/auth/2fa/enable", { preHandler: requireAuth }, async (req, reply) => {
    const { code } = req.body ?? {};
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });

    if (!user.totpSecret) {
      reply.code(400).send({ error: "Start 2FA setup first" });
      return;
    }
    if (typeof code !== "string" || !verifyTotp(user.totpSecret, code)) {
      reply.code(400).send({ error: "Invalid code" });
      return;
    }

    await prisma.user.update({ where: { id: user.id }, data: { totpEnabled: true } });
    await logAction(req, "auth.2fa-enable", "User", user.id, { username: user.username });
    // Shown this once; only their hashes are kept.
    return { recoveryCodes: await newRecoveryCodes(user.id) };
  });

  /** Replaces every recovery code, used or not. Takes the password, since a code is as good as the authenticator app. */
  app.post<{ Body: { password?: string } }>("/api/auth/2fa/recovery-codes", { preHandler: requireAuth }, async (req, reply) => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
    const { password } = req.body;
    if (typeof password !== "string" || !(await verifyPassword(password, user.passwordHash))) {
      return reply.code(401).send({ error: "Current password is incorrect" });
    }
    if (!user.totpEnabled) return reply.code(400).send({ error: "Turn on two-factor authentication first" });
    await logAction(req, "auth.2fa-recovery-codes", "User", user.id, { username: user.username });
    return { recoveryCodes: await newRecoveryCodes(user.id) };
  });

  app.post<{ Body: { password?: string } }>(
    "/api/auth/2fa/disable",
    { preHandler: requireAuth },
    async (req, reply) => {
      const { password } = req.body ?? {};
      const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });

      if (typeof password !== "string" || !(await verifyPassword(password, user.passwordHash))) {
        reply.code(401).send({ error: "Current password is incorrect" });
        return;
      }

      await prisma.user.update({ where: { id: user.id }, data: { totpSecret: null, totpEnabled: false, recoveryCodes: { deleteMany: {} } } });
      await logAction(req, "auth.2fa-disable", "User", user.id, { username: user.username });
      reply.code(204).send();
    },
  );
}
