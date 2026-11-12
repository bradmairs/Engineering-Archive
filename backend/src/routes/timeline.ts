import type { FastifyInstance } from "fastify";
import { prisma } from "../db.js";

export interface TimelineEvent {
  type: "photo" | "video" | "file" | "report" | "defect" | "defect-fixed" | "activity";
  at: string;
  title: string;
  detail?: string | null;
  mediaId?: string;
  fileId?: string;
  reportId?: string;
  defectId?: string;
  hasThumbnail?: boolean;
}

const ACTIVITY_LABELS: Record<string, string> = {
  "asset.create": "Asset created",
  "asset.update": "Asset details edited",
  "asset.restore": "Asset restored from Trash",
  "asset.mark-inspected": "Inspection recorded",
};

/**
 * Everything that has happened to one asset, newest first: photos and
 * videos (by capture date), documents (by last modified), revisions, site
 * visit reports, defects logged and fixed, and edits to the asset itself.
 */
export default async function timelineRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string } }>("/api/assets/:id/timeline", async (req, reply) => {
    const asset = await prisma.asset.findFirst({ where: { id: req.params.id, deletedAt: null } });
    if (!asset) return reply.code(404).send({ error: "not found" });

    const [media, files, reports, defects, activity] = await Promise.all([
      prisma.mediaItem.findMany({
        where: { assetId: asset.id, deletedAt: null },
        select: {
          id: true,
          kind: true,
          fileName: true,
          capturedAt: true,
          importedAt: true,
          aiDescription: true,
          notes: true,
          thumbnailPath: true,
        },
        orderBy: { capturedAt: "desc" },
        take: 2000,
      }),
      prisma.fileDocument.findMany({
        where: { assetId: asset.id, deletedAt: null },
        select: { id: true, fileName: true, category: true, modifiedAt: true, revisionLabel: true, revisionOfId: true },
        take: 1000,
      }),
      prisma.siteVisitReport.findMany({ where: { assetId: asset.id } }),
      prisma.defect.findMany({ where: { assetId: asset.id } }),
      prisma.auditLog.findMany({
        where: { targetType: "Asset", targetId: asset.id },
        orderBy: { createdAt: "desc" },
        take: 200,
      }),
    ]);

    const events: TimelineEvent[] = [];
    for (const m of media) {
      events.push({
        type: m.kind === "VIDEO" ? "video" : "photo",
        at: (m.capturedAt ?? m.importedAt).toISOString(),
        title: m.fileName,
        detail: m.notes || m.aiDescription,
        mediaId: m.id,
        hasThumbnail: !!m.thumbnailPath,
      });
    }
    for (const f of files) {
      const isRevision = !!f.revisionOfId || !!f.revisionLabel;
      events.push({
        type: "file",
        at: f.modifiedAt.toISOString(),
        title: f.fileName,
        detail: [f.category, isRevision && f.revisionLabel ? `revision ${f.revisionLabel}` : null].filter(Boolean).join(" · "),
        fileId: f.id,
      });
    }
    for (const r of reports) {
      events.push({
        type: "report",
        at: r.createdAt.toISOString(),
        title: r.title,
        detail: `${r.photoCount} photo${r.photoCount === 1 ? "" : "s"}${r.createdBy ? ` · by ${r.createdBy}` : ""}`,
        reportId: r.id,
      });
    }
    for (const d of defects) {
      events.push({
        type: "defect",
        at: d.createdAt.toISOString(),
        title: `Defect logged: ${d.title}`,
        detail: `${d.severity} severity${d.createdBy ? ` · by ${d.createdBy}` : ""}`,
        defectId: d.id,
      });
      if (d.resolvedAt) {
        events.push({ type: "defect-fixed", at: d.resolvedAt.toISOString(), title: `Defect fixed: ${d.title}`, defectId: d.id });
      }
    }
    for (const a of activity) {
      events.push({
        type: "activity",
        at: a.createdAt.toISOString(),
        title: ACTIVITY_LABELS[a.action] ?? a.action,
        detail: `by ${a.username}`,
      });
    }

    events.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    return { asset: { id: asset.id, name: asset.name }, events };
  });
}
