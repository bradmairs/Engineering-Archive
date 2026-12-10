import { prisma } from "../db.js";

/**
 * Assets with a maintenance interval set, soonest-due first. Due date = last
 * inspection (or asset creation, if never inspected) + the interval.
 */
export async function inspectionsDue() {
  const assets = await prisma.asset.findMany({
    where: { deletedAt: null, inspectionIntervalDays: { not: null } },
    select: { id: true, name: true, inspectionIntervalDays: true, lastInspectedAt: true, createdAt: true },
  });
  const now = new Date();
  return assets
    .map((asset) => {
      const base = asset.lastInspectedAt ?? asset.createdAt;
      const dueAt = new Date(base.getTime() + asset.inspectionIntervalDays! * 24 * 60 * 60 * 1000);
      return { ...asset, dueAt, overdue: dueAt < now };
    })
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
}
