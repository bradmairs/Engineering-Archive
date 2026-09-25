import { prisma } from "../db.js";

/**
 * Older versions put an "unsorted" placeholder in AI-suggested filenames when
 * an item hadn't been matched to an asset yet. Once renamed it's no longer
 * unsorted, so the word is dropped (`2026-09-10_123939_unsorted_tank.jpeg`
 * → `2026-09-10_123939_tank.jpeg`).
 */
export function stripUnsortedSegment(name: string): string {
  return name.replace(/_unsorted(?=[_.])/gi, "");
}

/** One-off/idempotent cleanup of suggestions stored by those older versions. */
export async function cleanStoredSuggestedNames(): Promise<number> {
  const rows = await prisma.mediaItem.findMany({
    where: { aiSuggestedName: { contains: "unsorted" } },
    select: { id: true, aiSuggestedName: true },
  });
  let changed = 0;
  for (const row of rows) {
    if (!row.aiSuggestedName) continue;
    const cleaned = stripUnsortedSegment(row.aiSuggestedName);
    if (cleaned === row.aiSuggestedName) continue;
    await prisma.mediaItem.update({ where: { id: row.id }, data: { aiSuggestedName: cleaned } });
    changed++;
  }
  return changed;
}
