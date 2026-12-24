import type { FastifyInstance } from "fastify";
import { config } from "../config.js";

/**
 * A minimal, hand-written OpenAPI 3.0 spec covering just the read-only
 * /api/external/* endpoints. This is what SirisAI's integration discovery
 * (`POST /siris/integrations` with this URL as `spec_url`) fetches to
 * auto-generate tools — it only inspects GET operations, so mutating
 * endpoints (like the site-visit-photo ingest route) are intentionally left
 * out of this document.
 */
export default async function openapiRoutes(app: FastifyInstance) {
  app.get("/api/openapi.json", async () => ({
    openapi: "3.0.3",
    info: {
      title: "Siris Engineering Archive",
      version: "2.9.2",
      description: "Read-only status and lookup endpoints for the water engineering photo/file archive.",
    },
    servers: [{ url: config.publicBaseUrl }],
    security: [{ ApiKeyAuth: [] }],
    components: {
      securitySchemes: {
        ApiKeyAuth: { type: "apiKey", in: "header", name: "X-API-Key" },
      },
    },
    paths: {
      "/api/external/status": {
        get: {
          operationId: "getArchiveStatus",
          summary: "Overall archive counts and last scan result",
          responses: { "200": { description: "OK" } },
        },
      },
      "/api/external/recent-media": {
        get: {
          operationId: "listRecentMedia",
          summary: "Recently imported photos/videos, optionally filtered by asset",
          parameters: [
            { name: "limit", in: "query", schema: { type: "integer", default: 20, maximum: 100 } },
            { name: "assetId", in: "query", schema: { type: "string" } },
          ],
          responses: { "200": { description: "OK" } },
        },
      },
      "/api/external/assets": {
        get: {
          operationId: "listAssets",
          summary: "All known assets (sites) with media/file counts",
          responses: { "200": { description: "OK" } },
        },
      },
      "/api/external/assets/{id}": {
        get: {
          operationId: "getAsset",
          summary: "A single asset with its most recent media and inspections",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "OK" }, "404": { description: "Not found" } },
        },
      },
      "/api/external/search": {
        get: {
          operationId: "searchArchive",
          summary: "Search assets, photos/videos, files and drawings, including the text inside documents (textMatch shows the words around a match)",
          parameters: [{ name: "q", in: "query", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "OK" } },
        },
      },
      "/api/external/drawings": {
        get: {
          operationId: "listDrawings",
          summary: "Engineering drawings in the drawing register, with their asset types, assets and location",
          parameters: [
            { name: "q", in: "query", schema: { type: "string" }, description: "Search number, title, description" },
            { name: "assetId", in: "query", schema: { type: "string" }, description: "Only drawings for this asset" },
            { name: "assetTypeId", in: "query", schema: { type: "string" }, description: "Only drawings for this asset type" },
            { name: "discipline", in: "query", schema: { type: "string" }, description: "e.g. civil, mechanical, electrical" },
          ],
          responses: { "200": { description: "OK" } },
        },
      },
      "/api/external/drawings/{id}": {
        get: {
          operationId: "getDrawing",
          summary: "A single drawing's register details, links, other revisions and the notes pinned on it",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "OK" }, "404": { description: "Not found" } },
        },
      },
      "/api/external/files": {
        get: {
          operationId: "listFiles",
          summary: "Documents/files (reports, drawings, spreadsheets), newest first; q also searches the text inside them",
          parameters: [
            { name: "q", in: "query", schema: { type: "string" }, description: "Search name, path, description and OCR text" },
            { name: "assetId", in: "query", schema: { type: "string" }, description: "Only files for this asset" },
            { name: "category", in: "query", schema: { type: "string" }, description: "e.g. drawing, document, spreadsheet" },
            { name: "limit", in: "query", schema: { type: "integer", default: 25, maximum: 100 } },
          ],
          responses: { "200": { description: "OK" } },
        },
      },
      "/api/external/media/{id}": {
        get: {
          operationId: "getMedia",
          summary: "A single photo/video: when and where it was taken, its asset, tags and AI description",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "OK" }, "404": { description: "Not found" } },
        },
      },
      "/api/external/inspections-due": {
        get: {
          operationId: "listInspectionsDue",
          summary: "Assets with a maintenance schedule, soonest inspection due first, with overdue ones flagged",
          responses: { "200": { description: "OK" } },
        },
      },
    },
  }));
}
