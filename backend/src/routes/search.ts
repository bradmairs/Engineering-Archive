import type { FastifyInstance } from "fastify";
import { AiUnavailable, interpretSearch } from "../services/aiDocuments.js";
import { runSearch } from "../services/searchQuery.js";

export default async function searchRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { q?: string } }>("/api/search", async (req) => {
    const q = req.query.q?.trim();
    if (!q) return { query: "", assets: [], media: [], files: [], drawings: [] };
    return runSearch(q);
  });

  /**
   * Plain-English search: Ollama turns the question into keywords (+ an
   * optional date range), each keyword runs through the normal search, and
   * the results are merged — best keyword's matches first.
   */
  app.get<{ Querystring: { question?: string } }>("/api/search/ask", async (req, reply) => {
    const question = req.query.question?.trim().slice(0, 300);
    if (!question) return reply.code(400).send({ error: "question is required" });
    let intent;
    try {
      intent = await interpretSearch(question);
    } catch (err) {
      if (err instanceof AiUnavailable) return reply.code(502).send({ error: err.message });
      throw err;
    }
    const range = {
      from: intent.from ? new Date(`${intent.from}T00:00:00Z`) : undefined,
      to: intent.to ? new Date(`${intent.to}T23:59:59Z`) : undefined,
    };
    const results = await Promise.all(intent.keywords.map((k) => runSearch(k, range)));
    const merge = <T extends { id: string }>(lists: T[][]) => {
      const seen = new Set<string>();
      return lists.flat().filter((item) => !seen.has(item.id) && seen.add(item.id));
    };
    return {
      query: question,
      interpretation: intent,
      assets: merge(results.map((r) => r.assets)),
      media: merge(results.map((r) => r.media)),
      files: merge(results.map((r) => r.files)),
      drawings: merge(results.map((r) => r.drawings)),
    };
  });
}
