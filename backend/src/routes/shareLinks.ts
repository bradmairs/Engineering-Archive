import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";

function shareUrl(token: string): string {
  return `${config.publicBaseUrl}/share/${token}`;
}

/**
 * Admin-only management of guest share links — a time-limited,
 * unauthenticated link to either a whole asset's media/files or a single
 * saved site visit report, for handing something to a contractor/client
 * without creating them a login. See routes/publicShare.ts for the
 * unauthenticated side that actually serves a link's content.
 */
export default async function shareLinkRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { assetId?: string; reportId?: string } }>("/api/share-links", async (req) => {
    const { assetId, reportId } = req.query;
    const links = await prisma.shareLink.findMany({
      where: { ...(assetId ? { assetId } : {}), ...(reportId ? { reportId } : {}) },
      orderBy: { createdAt: "desc" },
    });
    return links.map((link) => ({ ...link, url: shareUrl(link.token), expired: link.expiresAt < new Date() }));
  });

  app.post<{ Body: { kind?: "asset" | "report"; assetId?: string; reportId?: string; expiresInDays?: number } }>(
    "/api/share-links",
    async (req, reply) => {
      const { kind, assetId, reportId, expiresInDays } = req.body ?? {};
      if (kind !== "asset" && kind !== "report") {
        return reply.code(400).send({ error: 'kind must be "asset" or "report"' });
      }

      if (kind === "asset") {
        if (!assetId) return reply.code(400).send({ error: "assetId required" });
        const asset = await prisma.asset.findUnique({ where: { id: assetId } });
        if (!asset || asset.deletedAt) return reply.code(404).send({ error: "asset not found" });
      } else {
        if (!reportId) return reply.code(400).send({ error: "reportId required" });
        const report = await prisma.siteVisitReport.findUnique({ where: { id: reportId } });
        if (!report) return reply.code(404).send({ error: "report not found" });
      }

      const days = Math.min(365, Math.max(1, Number(expiresInDays) || 14));
      const token = randomBytes(24).toString("base64url");
      const link = await prisma.shareLink.create({
        data: {
          token,
          kind,
          assetId: kind === "asset" ? assetId : null,
          reportId: kind === "report" ? reportId : null,
          expiresAt: new Date(Date.now() + days * 24 * 60 * 60 * 1000),
          createdBy: req.user?.username,
        },
      });
      await logAction(req, "share-link.create", "ShareLink", link.id, { kind, assetId, reportId, expiresInDays: days });
      return reply.code(201).send({ ...link, url: shareUrl(link.token), expired: false });
    },
  );

  app.delete<{ Params: { id: string } }>("/api/share-links/:id", async (req, reply) => {
    const link = await prisma.shareLink.findUnique({ where: { id: req.params.id } });
    if (!link) return reply.code(404).send({ error: "not found" });
    await prisma.shareLink.delete({ where: { id: link.id } });
    await logAction(req, "share-link.revoke", "ShareLink", link.id, { kind: link.kind });
    return reply.code(204).send();
  });
}
