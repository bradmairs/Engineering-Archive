/*
  Warnings:

  - You are about to alter the column `fileSize` on the `FileDocument` table. The data in that column could be lost. The data in that column will be cast from `Int` to `Float`.
  - You are about to alter the column `fileSize` on the `MediaItem` table. The data in that column could be lost. The data in that column will be cast from `Int` to `Float`.

*/
-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_FileDocument" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "relPath" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileSize" REAL NOT NULL,
    "checksum" TEXT,
    "mimeType" TEXT,
    "category" TEXT,
    "description" TEXT,
    "importedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "modifiedAt" DATETIME NOT NULL,
    "assetId" TEXT,
    "needsReview" BOOLEAN NOT NULL DEFAULT true,
    "revisionLabel" TEXT,
    "revisionOfId" TEXT,
    "ocrText" TEXT,
    "ocrRanAt" DATETIME,
    CONSTRAINT "FileDocument_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FileDocument_revisionOfId_fkey" FOREIGN KEY ("revisionOfId") REFERENCES "FileDocument" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_FileDocument" ("assetId", "category", "checksum", "description", "fileName", "fileSize", "id", "importedAt", "mimeType", "modifiedAt", "needsReview", "ocrRanAt", "ocrText", "relPath", "revisionLabel", "revisionOfId") SELECT "assetId", "category", "checksum", "description", "fileName", "fileSize", "id", "importedAt", "mimeType", "modifiedAt", "needsReview", "ocrRanAt", "ocrText", "relPath", "revisionLabel", "revisionOfId" FROM "FileDocument";
DROP TABLE "FileDocument";
ALTER TABLE "new_FileDocument" RENAME TO "FileDocument";
CREATE UNIQUE INDEX "FileDocument_relPath_key" ON "FileDocument"("relPath");
CREATE INDEX "FileDocument_assetId_idx" ON "FileDocument"("assetId");
CREATE INDEX "FileDocument_category_idx" ON "FileDocument"("category");
CREATE INDEX "FileDocument_revisionOfId_idx" ON "FileDocument"("revisionOfId");
CREATE INDEX "FileDocument_needsReview_idx" ON "FileDocument"("needsReview");
CREATE INDEX "FileDocument_checksum_idx" ON "FileDocument"("checksum");
CREATE INDEX "FileDocument_modifiedAt_idx" ON "FileDocument"("modifiedAt");
CREATE INDEX "FileDocument_importedAt_idx" ON "FileDocument"("importedAt");
CREATE TABLE "new_MediaItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "relPath" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "mimeType" TEXT,
    "fileSize" REAL NOT NULL,
    "checksum" TEXT,
    "capturedAt" DATETIME,
    "importedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "modifiedAt" DATETIME NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "durationSec" REAL,
    "cameraMake" TEXT,
    "cameraModel" TEXT,
    "lensModel" TEXT,
    "gpsLat" REAL,
    "gpsLon" REAL,
    "gpsAltitude" REAL,
    "locationName" TEXT,
    "address" TEXT,
    "thumbnailPath" TEXT,
    "rawMetadata" TEXT,
    "assetId" TEXT,
    "needsReview" BOOLEAN NOT NULL DEFAULT true,
    "deletedAt" DATETIME,
    "aiDescription" TEXT,
    "aiSuggestedName" TEXT,
    "aiSuggestedAssetId" TEXT,
    "aiAnalyzedAt" DATETIME,
    "externalSource" TEXT,
    "externalId" TEXT,
    CONSTRAINT "MediaItem_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "MediaItem_aiSuggestedAssetId_fkey" FOREIGN KEY ("aiSuggestedAssetId") REFERENCES "Asset" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_MediaItem" ("address", "aiAnalyzedAt", "aiDescription", "aiSuggestedAssetId", "aiSuggestedName", "assetId", "cameraMake", "cameraModel", "capturedAt", "checksum", "deletedAt", "durationSec", "externalId", "externalSource", "fileName", "fileSize", "gpsAltitude", "gpsLat", "gpsLon", "height", "id", "importedAt", "kind", "lensModel", "locationName", "mimeType", "modifiedAt", "needsReview", "rawMetadata", "relPath", "thumbnailPath", "width") SELECT "address", "aiAnalyzedAt", "aiDescription", "aiSuggestedAssetId", "aiSuggestedName", "assetId", "cameraMake", "cameraModel", "capturedAt", "checksum", "deletedAt", "durationSec", "externalId", "externalSource", "fileName", "fileSize", "gpsAltitude", "gpsLat", "gpsLon", "height", "id", "importedAt", "kind", "lensModel", "locationName", "mimeType", "modifiedAt", "needsReview", "rawMetadata", "relPath", "thumbnailPath", "width" FROM "MediaItem";
DROP TABLE "MediaItem";
ALTER TABLE "new_MediaItem" RENAME TO "MediaItem";
CREATE UNIQUE INDEX "MediaItem_relPath_key" ON "MediaItem"("relPath");
CREATE INDEX "MediaItem_assetId_idx" ON "MediaItem"("assetId");
CREATE INDEX "MediaItem_aiSuggestedAssetId_idx" ON "MediaItem"("aiSuggestedAssetId");
CREATE INDEX "MediaItem_kind_idx" ON "MediaItem"("kind");
CREATE INDEX "MediaItem_checksum_idx" ON "MediaItem"("checksum");
CREATE INDEX "MediaItem_importedAt_idx" ON "MediaItem"("importedAt");
CREATE INDEX "MediaItem_deletedAt_capturedAt_idx" ON "MediaItem"("deletedAt", "capturedAt");
CREATE INDEX "MediaItem_deletedAt_kind_idx" ON "MediaItem"("deletedAt", "kind");
CREATE INDEX "MediaItem_deletedAt_assetId_fileSize_idx" ON "MediaItem"("deletedAt", "assetId", "fileSize");
CREATE INDEX "MediaItem_deletedAt_needsReview_idx" ON "MediaItem"("deletedAt", "needsReview");
CREATE INDEX "MediaItem_deletedAt_aiAnalyzedAt_idx" ON "MediaItem"("deletedAt", "aiAnalyzedAt");
CREATE INDEX "MediaItem_capturedAt_idx" ON "MediaItem"("capturedAt");
CREATE UNIQUE INDEX "MediaItem_externalSource_externalId_key" ON "MediaItem"("externalSource", "externalId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
