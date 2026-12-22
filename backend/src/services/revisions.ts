import { prisma } from "../db.js";

interface Doc {
  id: string;
  revisionOfId: string | null;
}

/** Makes `doc` a revision of `target` (or of target's own root), keeping every group flat: one root, everything else pointing at it. */
export async function linkRevision(doc: Doc, target: Doc) {
  let rootId = target.revisionOfId ?? target.id;
  if (rootId === doc.id) {
    // Making the group's root a revision of one of its own revisions: that one becomes the root instead.
    rootId = target.id;
    await prisma.fileDocument.update({ where: { id: target.id }, data: { revisionOfId: null } });
  }
  // This doc may already be a root with revisions of its own: they move to the new root too.
  const [, updated] = await prisma.$transaction([
    prisma.fileDocument.updateMany({ where: { revisionOfId: doc.id, id: { not: rootId } }, data: { revisionOfId: rootId } }),
    prisma.fileDocument.update({ where: { id: doc.id }, data: { revisionOfId: rootId } }),
  ]);
  return { updated, rootId };
}
