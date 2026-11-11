import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
import { notificationChannels, sendNotification } from "../services/notify.js";

/** Admin-only: which notification channels are configured, and a test send. */
export default async function notificationRoutes(app: FastifyInstance) {
  app.get("/api/notifications", async () => {
    const state = await prisma.notificationState.findUnique({ where: { key: "reviewDigest.lastCheckedAt" } });
    return { channels: notificationChannels(), lastCheckedAt: state?.value ?? null };
  });

  app.post("/api/notifications/test", async (req, reply) => {
    const channels = notificationChannels();
    if (!channels.ntfy && !channels.webhook) {
      return reply.code(400).send({ error: "No notification channel is configured (set NTFY_BASE_URL + NTFY_TOPIC or NOTIFY_WEBHOOK_URL)" });
    }
    const result = await sendNotification({
      title: "Engineering Archive: test notification",
      message: `Notifications are working. Sent by ${req.user?.username ?? "an admin"}.`,
      path: "/",
      tags: ["white_check_mark"],
      data: { event: "test" },
    });
    await logAction(req, "notifications.test", "Notification", null, result);
    if (result.errors.length) return reply.code(502).send({ error: result.errors.join("; "), sent: result.sent });
    return result;
  });
}
