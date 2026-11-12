import { config } from "../config.js";
import { prisma } from "../db.js";

export interface NotificationMessage {
  title: string;
  message: string;
  path?: string; // app route the notification should open, e.g. "/review"
  tags?: string[];
  data?: Record<string, unknown>;
}

const LAST_DIGEST_KEY = "reviewDigest.lastCheckedAt";

export function notificationChannels() {
  return {
    ntfy: !!(config.ntfyBaseUrl && config.ntfyTopic),
    webhook: !!config.notifyWebhookUrl,
  };
}

function linkFor(path?: string): string | undefined {
  if (!path) return undefined;
  const base = config.notifyLinkBaseUrl || config.publicBaseUrl;
  return base ? `${base.replace(/\/+$/, "")}${path}` : undefined;
}

async function post(url: string, init: RequestInit): Promise<void> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  } finally {
    clearTimeout(timeout);
  }
}

/** Sends to every configured channel. Returns per-channel errors (empty when all succeeded). */
export async function sendNotification(msg: NotificationMessage): Promise<{ sent: string[]; errors: string[] }> {
  const sent: string[] = [];
  const errors: string[] = [];
  const click = linkFor(msg.path);

  if (config.ntfyBaseUrl && config.ntfyTopic) {
    // Header values must be ASCII; ntfy's JSON publish avoids that limit.
    try {
      await post(config.ntfyBaseUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(config.ntfyToken ? { Authorization: `Bearer ${config.ntfyToken}` } : {}),
        },
        body: JSON.stringify({
          topic: config.ntfyTopic,
          title: msg.title,
          message: msg.message,
          tags: msg.tags,
          ...(click ? { click } : {}),
        }),
      });
      sent.push("ntfy");
    } catch (err) {
      errors.push(`ntfy: ${(err as Error).message}`);
    }
  }

  if (config.notifyWebhookUrl) {
    try {
      await post(config.notifyWebhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: "siris-engineering-archive",
          title: msg.title,
          message: msg.message,
          url: click ?? null,
          ...msg.data,
        }),
      });
      sent.push("webhook");
    } catch (err) {
      errors.push(`webhook: ${(err as Error).message}`);
    }
  }

  return { sent, errors };
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/**
 * After a scan: if new photos/videos or files have arrived needing review
 * since the last check, send one summary notification. The first ever run
 * only records the time (no alert about the existing backlog).
 */
export async function sendReviewDigest(): Promise<{ media: number; files: number; sent: boolean }> {
  const channels = notificationChannels();
  if (!channels.ntfy && !channels.webhook) return { media: 0, files: 0, sent: false };

  const checkedAt = new Date();
  const state = await prisma.notificationState.findUnique({ where: { key: LAST_DIGEST_KEY } });
  await prisma.notificationState.upsert({
    where: { key: LAST_DIGEST_KEY },
    create: { key: LAST_DIGEST_KEY, value: checkedAt.toISOString() },
    update: { value: checkedAt.toISOString() },
  });
  if (!state) return { media: 0, files: 0, sent: false };

  const since = new Date(state.value);
  const window = { gt: since, lte: checkedAt };
  const [media, files] = await Promise.all([
    prisma.mediaItem.count({ where: { deletedAt: null, needsReview: true, importedAt: window } }),
    prisma.fileDocument.count({ where: { deletedAt: null, needsReview: true, importedAt: window } }),
  ]);
  if (!media && !files) return { media, files, sent: false };

  const parts = [media ? plural(media, "photo/video") : null, files ? plural(files, "file") : null].filter(Boolean);
  const result = await sendNotification({
    title: "Engineering Archive: new items to review",
    message: `${parts.join(" and ")} arrived and ${media + files === 1 ? "needs" : "need"} review.`,
    path: media ? "/review" : "/file-review",
    tags: ["inbox_tray"],
    data: { event: "review.digest", newMedia: media, newFiles: files },
  });
  return { media, files, sent: result.sent.length > 0 };
}
