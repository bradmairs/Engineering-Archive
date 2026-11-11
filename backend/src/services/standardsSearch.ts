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
