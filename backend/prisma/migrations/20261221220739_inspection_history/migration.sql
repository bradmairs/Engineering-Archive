-- CreateTable
CREATE TABLE "Inspection" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "assetId" TEXT NOT NULL,
    "inspectedAt" DATETIME NOT NULL,
    "condition" INTEGER,
    "notes" TEXT,
    "createdBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Inspection_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "_InspectionToMediaItem" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,
    CONSTRAINT "_InspectionToMediaItem_A_fkey" FOREIGN KEY ("A") REFERENCES "Inspection" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "_InspectionToMediaItem_B_fkey" FOREIGN KEY ("B") REFERENCES "MediaItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "Inspection_assetId_inspectedAt_idx" ON "Inspection"("assetId", "inspectedAt");

-- CreateIndex
CREATE UNIQUE INDEX "_InspectionToMediaItem_AB_unique" ON "_InspectionToMediaItem"("A", "B");

-- CreateIndex
CREATE INDEX "_InspectionToMediaItem_B_index" ON "_InspectionToMediaItem"("B");

-- The date already on each asset becomes the first entry in its history.
INSERT INTO "Inspection" ("id", "assetId", "inspectedAt", "createdAt")
SELECT lower(hex(randomblob(12))), "id", "lastInspectedAt", "lastInspectedAt" FROM "Asset" WHERE "lastInspectedAt" IS NOT NULL;
