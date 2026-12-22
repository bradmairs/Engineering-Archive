import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import PDFDocument from "pdfkit";
import sharp from "sharp";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { logAction } from "../services/audit.js";
import { contentDisposition } from "../utils/contentDisposition.js";
import { sendDiskFile } from "../utils/sendFile.js";
import { parseDate, rangeEnd, rangeStart } from "../utils/validate.js";

function sanitizeAssetName(name: string): string {
  return name.replace(/[/\\:*?"<>|]/g, "_").trim() || "asset";
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

interface ReportSource {
  asset: { id: string; name: string; address: string | null; assetType: { label: string } | null };
  items: { fileName: string; thumbnailPath: string | null; capturedAt: Date | null; locationName: string | null }[];
  notes?: string;
  from?: string;
  to?: string;
}

/** Fills in a PDFDocument with the report content and writes it to `destPath`, waiting until the file is fully flushed to disk. */
async function writeReportPdf(destPath: string, { asset, items, notes, from, to }: ReportSource) {
  const doc = new PDFDocument({ margin: 50 });
  const destStream = createWriteStream(destPath);
  doc.pipe(destStream);

  doc.fontSize(20).text(asset.name, { continued: false });
  if (asset.assetType) doc.fontSize(12).fillColor("#64748b").text(asset.assetType.label);
  doc.moveDown(0.5);
  doc.fontSize(10).fillColor("#64748b").text(`Report generated ${new Date().toLocaleString()}`);
  if (from || to) {
    doc.text(`Covering ${from ? formatDate(from) : "the start"} to ${to ? formatDate(to) : "now"}`);
  }
  if (asset.address) doc.text(asset.address);
  doc.fillColor("black");

  if (notes) {
    doc.moveDown();
    doc.fontSize(12).text("Notes", { underline: true });
    doc.fontSize(10).text(notes);
  }

  doc.moveDown();
  doc
    .fontSize(10)
    .fillColor("#64748b")
    .text(`${items.length} photo${items.length === 1 ? "" : "s"} in this report`);
  doc.fillColor("black");

  for (const item of items) {
    if (!item.thumbnailPath) continue;
    const abs = path.join(config.thumbnailDir, item.thumbnailPath);
    const exists = await fs.access(abs).then(() => true, () => false);
    if (!exists) continue;

    // Read first: an unreadable thumbnail skips its page instead of failing the whole report.
    const image = await sharp(abs).jpeg({ quality: 90 }).toBuffer().catch(() => null);
    if (!image) continue;

    doc.addPage();
    doc.image(image, { fit: [500, 550], align: "center" });
    doc.moveDown(0.5);
    doc.fontSize(10).fillColor("#64748b");
    doc.text(item.fileName);
    if (item.capturedAt) doc.text(formatDate(item.capturedAt.toISOString()));
    if (item.locationName) doc.text(item.locationName);
    doc.fillColor("black");
  }

  // Wait for the file's own 'finish' event, not PDFKit's 'end' — 'end' only
  // means the readable side has no more data to give, not that the OS has
  // actually finished writing it to disk. Resolving too early here would
  // let a client GET the report a moment before it's fully committed.
  await new Promise<void>((resolve, reject) => {
    destStream.on("finish", resolve);
    destStream.on("error", reject);
    doc.on("error", reject);
    doc.end();
  });
}

interface CreateReportBody {
  from?: string;
  to?: string;
  notes?: string;
  title?: string;
}

export default async function reportRoutes(app: FastifyInstance) {
  /**
   * Generates a site-visit PDF for an asset and saves it as a durable
   * record (APP_DATA_DIR/reports/ + a SiteVisitReport row) — unlike the
   * photos it's built from, a saved report keeps its content even if those
   * photos are later reassigned or deleted.
   */
  app.post<{ Params: { id: string }; Body: CreateReportBody }>(
    "/api/assets/:id/report",
    async (req, reply) => {
      const asset = await prisma.asset.findUnique({
        where: { id: req.params.id },
        include: { assetType: true },
      });
      if (!asset || asset.deletedAt) return reply.code(404).send({ error: "not found" });

      const { from, to, notes, title } = req.body ?? {};
      if (title !== undefined && title !== null && typeof title !== "string") {
        return reply.code(400).send({ error: "title must be a string" });
      }
      if (notes !== undefined && notes !== null && typeof notes !== "string") {
        return reply.code(400).send({ error: "notes must be a string" });
      }
      for (const [field, value] of [["from", from], ["to", to]] as const) {
        const parsed = parseDate(value, field);
        if (!parsed.ok) return reply.code(400).send({ error: parsed.error });
      }
      const items = await prisma.mediaItem.findMany({
        where: {
          assetId: asset.id,
          deletedAt: null,
          kind: "PHOTO",
          ...(from || to
            ? { capturedAt: { ...(from ? { gte: rangeStart(from) } : {}), ...(to ? { lte: rangeEnd(to) } : {}) } }
            : {}),
        },
        orderBy: { capturedAt: "asc" },
      });

      await fs.mkdir(config.reportsDir, { recursive: true });
      const fileName = `${randomUUID()}.pdf`;
      const absPath = path.join(config.reportsDir, fileName);
      await writeReportPdf(absPath, { asset, items, notes, from, to });

      const report = await prisma.siteVisitReport.create({
        data: {
          assetId: asset.id,
          title: title?.trim() || `${asset.name} site visit report`,
          notes: notes || null,
          fromDate: from ? new Date(from) : null,
          toDate: to ? new Date(to) : null,
          photoCount: items.length,
          fileName,
          createdBy: req.user?.username,
        },
      });

      await logAction(req, "report.create", "SiteVisitReport", report.id, { assetName: asset.name });
      reply.code(201);
      return report;
    },
  );

  app.get<{ Querystring: { assetId?: string } }>("/api/site-visit-reports", async (req) =>
    prisma.siteVisitReport.findMany({
      where: req.query.assetId ? { assetId: req.query.assetId } : undefined,
      orderBy: { createdAt: "desc" },
    }),
  );

  app.get<{ Params: { id: string } }>("/api/site-visit-reports/:id/download", async (req, reply) => {
    const report = await prisma.siteVisitReport.findUnique({ where: { id: req.params.id } });
    if (!report) return reply.code(404).send({ error: "not found" });

    const absPath = path.join(config.reportsDir, report.fileName);
    return sendDiskFile(req, reply, absPath, {
      contentType: "application/pdf",
      disposition: contentDisposition("attachment", `${sanitizeAssetName(report.title)}.pdf`),
    });
  });

  app.delete<{ Params: { id: string } }>("/api/site-visit-reports/:id", async (req, reply) => {
    const report = await prisma.siteVisitReport.findUnique({ where: { id: req.params.id } });
    if (!report) return reply.code(404).send({ error: "not found" });

    await fs.unlink(path.join(config.reportsDir, report.fileName)).catch(() => undefined);
    await prisma.siteVisitReport.delete({ where: { id: report.id } });
    await logAction(req, "report.delete", "SiteVisitReport", report.id, { title: report.title });
    reply.code(204).send();
  });
}
