import type { FastifyInstance } from "fastify";
import { runSearch } from "../services/searchQuery.js";

export default async function searchRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { q?: string } }>("/api/search", async (req) => {
    const q = req.query.q?.trim();
    if (!q) return { query: "", assets: [], media: [], files: [] };
    return runSearch(q);
  });
}
