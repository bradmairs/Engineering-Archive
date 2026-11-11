import { createReadStream, createWriteStream } from "node:fs";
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
import { parseDate } from "../utils/validate.js";

function sanitizeAssetName(name: string): string {
  return name.replace(/[/\\:*?"<>|]/g, "_").trim() || "asset";
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

interface ReportSource {
  asset: { id: string; name: string; address: string | null; assetType: { label: string } | null };
  items: {
    relPath: string;
    fileName: string;
    thumbnailPath: string | null;
    capturedAt: Date | null;
    locationName: string | null;
    notes?: string | null;
  }[];
  defects?: { title: string; severity: string; status: string; description: string | null; createdAt: Date }[];
  notes?: string;
  from?: string;
  to?: string;
}

/** Fills in a PDFDocument with the report content and writes it to `destPath`, waiting until the file is fully flushed to disk. */
/**
 * Print-quality image for one report page: the original photo, auto-rotated
 * from its EXIF orientation and scaled to ~200 dpi for the page's 500x550pt
 * frame. Falls back to the cached thumbnail if the original can't be read
 * (NAS offline, unsupported format). Reports used to embed the 480px
 * thumbnail, which printed soft.
 */
async function reportImage(item: ReportSource["items"][number]): Promise<Buffer | string | null> {
  try {
    return await sharp(path.join(config.mediaRoot, item.relPath), { failOn: "none" })
      .rotate()
      .resize({ width: 1500, height: 1650, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 85, mozjpeg: true })
      .toBuffer();
  } catch {
    if (!item.thumbnailPath) return null;
    const abs = path.join(config.thumbnailDir, item.thumbnailPath);
    return (await fs.access(abs).then(() => true, () => false)) ? abs : null;
  }
}

const SEVERITY_COLOR: Record<string, string> = { critical: "#b91c1c", high: "#c2410c", medium: "#a16207", low: "#475569" };

async function writeReportPdf(destPath: string, { asset, items, notes, from, to, defects = [] }: ReportSource) {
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

  if (defects.length) {
    doc.moveDown();
    doc.fontSize(12).fillColor("black").text(`Defects (${defects.length})`, { underline: true });
    for (const d of defects) {
      doc.moveDown(0.3);
      doc
        .fontSize(10)
        .fillColor(SEVERITY_COLOR[d.severity] ?? "#475569")
        .text(`${d.severity.toUpperCase()} · ${d.status}`, { continued: true })
        .fillColor("black")
        .text(`  ${d.title}`);
      doc.fontSize(9).fillColor("#64748b").text(`Logged ${formatDate(d.createdAt.toISOString())}`);
      if (d.description) doc.fillColor("black").text(d.description);
    }
    doc.fillColor("black");
  }

  doc.moveDown();
  doc
    .fontSize(10)
    .fillColor("#64748b")
    .text(`${items.length} photo${items.length === 1 ? "" : "s"} in this report`);
  doc.fillColor("black");

  for (const item of items) {
    const image = await reportImage(item);
    if (!image) continue;

    doc.addPage();
    doc.image(image, { fit: [500, 550], align: "center" });
    doc.moveDown(0.5);
    doc.fontSize(10).fillColor("#64748b");
    doc.text(item.fileName);
    if (item.capturedAt) doc.text(formatDate(item.capturedAt.toISOString()));
    if (item.locationName) doc.text(item.locationName);
    if (item.notes) doc.fillColor("black").text(item.notes);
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
            ? { capturedAt: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } }
            : {}),
        },
        orderBy: { capturedAt: "asc" },
      });

      await fs.mkdir(config.reportsDir, { recursive: true });
      const fileName = `${randomUUID()}.pdf`;
      const absPath = path.join(config.reportsDir, fileName);
      // Open/monitoring defects, plus any fixed within the report's window.
      const defects = await prisma.defect.findMany({
        where: {
          assetId: asset.id,
          OR: [
            { status: { not: "fixed" } },
            ...(from || to
              ? [{ resolvedAt: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } }]
              : []),
          ],
        },
        orderBy: [{ status: "asc" }, { createdAt: "asc" }],
      });
      await writeReportPdf(absPath, { asset, items, notes, from, to, defects });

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
    const exists = await fs.access(absPath).then(() => true, () => false);
    if (!exists) return reply.code(404).send({ error: "Report file is missing on disk" });

    reply.header("Content-Type", "application/pdf");
    reply.header("Content-Disposition", contentDisposition("attachment", `${sanitizeAssetName(report.title)}.pdf`));
    return reply.send(createReadStream(absPath));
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
