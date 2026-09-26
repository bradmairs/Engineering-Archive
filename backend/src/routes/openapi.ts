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
      version: "1.0.0",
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
          summary: "A single asset with its most recent media",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "OK" }, "404": { description: "Not found" } },
        },
      },
      "/api/external/standards": {
        get: {
          operationId: "listStandards",
          summary: "All engineering standards/specification profiles (summary fields only)",
          responses: { "200": { description: "OK" } },
        },
      },
      "/api/external/standards/{slug}": {
        get: {
          operationId: "getStandard",
          summary: "A single standards profile, with its full rule set",
          parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "OK" }, "404": { description: "Not found" } },
        },
      },
      "/api/external/standards/{slug}/documents": {
        get: {
          operationId: "listStandardDocuments",
          summary: "Reference documents attached to a standards profile",
          parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "OK" }, "404": { description: "Not found" } },
        },
      },
      "/api/external/standards/{slug}/documents/{docId}": {
        get: {
          operationId: "downloadStandardDocument",
          summary: "Download a standards profile's reference document",
          parameters: [
            { name: "slug", in: "path", required: true, schema: { type: "string" } },
            { name: "docId", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: { "200": { description: "OK" }, "404": { description: "Not found" } },
        },
      },
    },
  }));
}
