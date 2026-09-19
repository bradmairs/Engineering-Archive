-- AlterTable
ALTER TABLE "Asset" ADD COLUMN "deletedAt" DATETIME;
ALTER TABLE "Asset" ADD COLUMN "inspectionIntervalDays" INTEGER;
ALTER TABLE "Asset" ADD COLUMN "lastInspectedAt" DATETIME;
ALTER TABLE "Asset" ADD COLUMN "serviceAreaGeoJson" TEXT;

-- AlterTable
ALTER TABLE "MediaItem" ADD COLUMN "deletedAt" DATETIME;

-- CreateTable
CREATE TABLE "ShareLink" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "token" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "assetId" TEXT,
    "reportId" TEXT,
    "expiresAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,
    CONSTRAINT "ShareLink_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ShareLink_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "SiteVisitReport" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "ShareLink_token_key" ON "ShareLink"("token");

-- CreateIndex
CREATE INDEX "ShareLink_assetId_idx" ON "ShareLink"("assetId");

-- CreateIndex
CREATE INDEX "ShareLink_reportId_idx" ON "ShareLink"("reportId");

-- CreateIndex
CREATE INDEX "Asset_deletedAt_idx" ON "Asset"("deletedAt");

-- CreateIndex
CREATE INDEX "MediaItem_deletedAt_idx" ON "MediaItem"("deletedAt");
