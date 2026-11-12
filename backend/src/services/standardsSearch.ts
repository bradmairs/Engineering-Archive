import { prisma } from "../db.js";
import { scoreText, searchTerms, snippet } from "../utils/searchText.js";

export interface StandardsTextHit {
  documentId: string;
  filename: string;
  page: number;
  pageCount: number | null;
  snippet: string;
  score: number;
  profile: { id: string; slug: string; name: string };
}

/**
 * Finds pages of standards documents containing every search term (quoted
 * phrases stay together), best matches first. Snippets mark matched terms
 * with [[ ]].
 */
export async function searchStandardsText(query: string, limit = 40) {
  const terms = searchTerms(query);
  if (!terms.length) return { query, terms, items: [] as StandardsTextHit[], indexedDocuments: 0 };

  const [pages, indexedDocuments] = await Promise.all([
    prisma.standardsDocumentPage.findMany({
      where: { AND: terms.map((t) => ({ text: { contains: t } })) },
      take: 400,
      include: {
        document: {
          select: {
            id: true,
            filename: true,
            pageCount: true,
            profile: { select: { id: true, slug: true, name: true } },
          },
        },
      },
    }),
    prisma.standardsDocument.count({ where: { textExtractedAt: { not: null } } }),
  ]);

  const items: StandardsTextHit[] = pages
    .map((p) => ({
      documentId: p.document.id,
      filename: p.document.filename,
      page: p.page,
      pageCount: p.document.pageCount,
      snippet: snippet(p.text, terms),
      score: scoreText(p.text, terms),
      profile: p.document.profile,
    }))
    .sort((a, b) => b.score - a.score || a.filename.localeCompare(b.filename) || a.page - b.page)
    .slice(0, Math.min(Math.max(1, limit || 40), 100));

  return { query, terms, items, indexedDocuments };
}

/**
 * Relevance-ranked page search for natural-language questions (Ask the
 * archive). Unlike searchStandardsText it doesn't require every word: each
 * page is scored by the words it contains, weighted by rarity across all
 * pages (so "minimum" or "cover" count for more than "water", which is on
 * nearly every page), plus a bonus for consecutive word pairs from the
 * question appearing together ("minimum cover").
 */
export async function rankStandardsPages(
  question: string,
  extraTerms: string[] = [],
  limit = 8,
): Promise<(StandardsTextHit & { context: string })[]> {
  const words = searchTerms(question).flatMap((t) => t.split(/\s+/));
  const terms = [...new Set([...words, ...extraTerms.flatMap((t) => searchTerms(t))])].filter((t) => t.length > 2);
  if (!terms.length) return [];
  const phrases = words.slice(1).map((w, i) => `${words[i]} ${w}`);

  const [pages, total] = await Promise.all([
    prisma.standardsDocumentPage.findMany({
      where: { OR: terms.map((t) => ({ text: { contains: t } })) },
      take: 3000,
      include: {
        document: { select: { id: true, filename: true, pageCount: true, profile: { select: { id: true, slug: true, name: true } } } },
      },
    }),
    prisma.standardsDocumentPage.count(),
  ]);
  if (!pages.length) return [];

  const lowered = pages.map((p) => p.text.toLowerCase().replace(/\s+/g, " "));
  const idf = new Map(
    terms.map((t) => {
      const df = lowered.filter((text) => text.includes(t)).length;
      return [t, Math.log(1 + total / (1 + df))];
    }),
  );

  return pages
    .map((p, i) => {
      const text = lowered[i];
      let score = 0;
      for (const t of terms) {
        const hits = Math.min(text.split(t).length - 1, 5);
        if (hits) score += idf.get(t)! * (1 + Math.log(hits));
      }
      for (const phrase of phrases) if (text.includes(phrase)) score += 3;
      return { p, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ p, score }) => ({
      documentId: p.document.id,
      filename: p.document.filename,
      page: p.page,
      pageCount: p.document.pageCount,
      snippet: snippet(p.text, [...phrases.filter((ph) => lowered[pages.indexOf(p)].includes(ph)), ...terms]),
      // A much longer excerpt for the AI answer: table values sit well away
      // from the heading words that matched.
      context: snippet(p.text, [...phrases.filter((ph) => lowered[pages.indexOf(p)].includes(ph)), ...terms], 900).replace(/\[\[|\]\]/g, ""),
      score: Math.round(score * 10) / 10,
      profile: p.document.profile,
    }));
}
