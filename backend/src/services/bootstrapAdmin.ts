import type { FastifyBaseLogger } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { hashPassword } from "./passwordAuth.js";

/**
 * Creates the first WebUI login from ADMIN_USERNAME/ADMIN_PASSWORD once, the
 * first time the app starts with an empty User table. There's no
 * self-registration flow, so this is the only way to get an initial account
 * — after that, change/rotate credentials directly in the database.
 */
export async function ensureAdminUser(log: Pick<FastifyBaseLogger, "info" | "warn">) {
  const existing = await prisma.user.count();
  if (existing > 0) return;

  if (!config.adminUsername || !config.adminPassword) {
    log.warn(
      "No login exists yet and ADMIN_USERNAME/ADMIN_PASSWORD are not set — set both and restart to create one.",
    );
    return;
  }

  const passwordHash = await hashPassword(config.adminPassword);
  await prisma.user.create({ data: { username: config.adminUsername, passwordHash } });
  log.info(`Created initial login for "${config.adminUsername}"`);
}
