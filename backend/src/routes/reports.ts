import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import PDFDocument from "pdfkit";
import { config } from "../config.js";
import { prisma } from "../db.js";

function sanitizeAssetName(name: string): string {
  return name.replace(/[/\\:*?"<>|]/g, "_").trim() || "asset";
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

interface ReportQuery {
  from?: string;
  to?: string;
  notes?: string;
}

/**
 * Generates a shareable site-visit-style PDF for one asset: a cover section
 * (asset, date range, free-text notes) followed by one page per photo with
 * its caption. Built on demand from whatever's already in the archive for
 * that asset/date range — nothing about a "report" is persisted.
 */
export default async function reportRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string }; Querystring: ReportQuery }>(
    "/api/assets/:id/report",
    async (req, reply) => {
      const asset = await prisma.asset.findUnique({
        where: { id: req.params.id },
        include: { assetType: true },
      });
      if (!asset) return reply.code(404).send({ error: "not found" });

      const { from, to, notes } = req.query;
      const items = await prisma.mediaItem.findMany({
        where: {
          assetId: asset.id,
          kind: "PHOTO",
          ...(from || to
            ? { capturedAt: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } }
            : {}),
        },
        orderBy: { capturedAt: "asc" },
      });

      const fileName = `${sanitizeAssetName(asset.name)} site visit report.pdf`;
      reply.header("Content-Type", "application/pdf");
      reply.header("Content-Disposition", `attachment; filename="${fileName}"`);

      const doc = new PDFDocument({ margin: 50 });
      reply.send(doc);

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

        doc.addPage();
        doc.image(abs, { fit: [500, 550], align: "center" });
        doc.moveDown(0.5);
        doc.fontSize(10).fillColor("#64748b");
        doc.text(item.fileName);
        if (item.capturedAt) doc.text(formatDate(item.capturedAt.toISOString()));
        if (item.locationName) doc.text(item.locationName);
        doc.fillColor("black");
      }

      // The handler must not resolve until PDFKit has actually finished
      // flushing every buffered chunk to the response — otherwise Fastify's
      // own end-of-request handling races the stream and truncates it
      // ("write after end"). archive.finalize() (used for the zip export,
      // above) already returns such a promise; PDFDocument doesn't, so wait
      // on its 'end' event instead.
      await new Promise<void>((resolve, reject) => {
        doc.on("end", resolve);
        doc.on("error", reject);
        doc.end();
      });
    },
  );
}
