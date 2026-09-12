-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_MediaItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "relPath" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "mimeType" TEXT,
    "fileSize" INTEGER NOT NULL,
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
    "aiDescription" TEXT,
    "aiSuggestedName" TEXT,
    "aiSuggestedAssetId" TEXT,
    "aiAnalyzedAt" DATETIME,
    "externalSource" TEXT,
    "externalId" TEXT,
    CONSTRAINT "MediaItem_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "MediaItem_aiSuggestedAssetId_fkey" FOREIGN KEY ("aiSuggestedAssetId") REFERENCES "Asset" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_MediaItem" ("address", "assetId", "cameraMake", "cameraModel", "capturedAt", "checksum", "durationSec", "externalId", "externalSource", "fileName", "fileSize", "gpsAltitude", "gpsLat", "gpsLon", "height", "id", "importedAt", "kind", "lensModel", "locationName", "mimeType", "modifiedAt", "needsReview", "rawMetadata", "relPath", "thumbnailPath", "width") SELECT "address", "assetId", "cameraMake", "cameraModel", "capturedAt", "checksum", "durationSec", "externalId", "externalSource", "fileName", "fileSize", "gpsAltitude", "gpsLat", "gpsLon", "height", "id", "importedAt", "kind", "lensModel", "locationName", "mimeType", "modifiedAt", "needsReview", "rawMetadata", "relPath", "thumbnailPath", "width" FROM "MediaItem";
DROP TABLE "MediaItem";
ALTER TABLE "new_MediaItem" RENAME TO "MediaItem";
CREATE UNIQUE INDEX "MediaItem_relPath_key" ON "MediaItem"("relPath");
CREATE INDEX "MediaItem_assetId_idx" ON "MediaItem"("assetId");
CREATE INDEX "MediaItem_aiSuggestedAssetId_idx" ON "MediaItem"("aiSuggestedAssetId");
CREATE INDEX "MediaItem_capturedAt_idx" ON "MediaItem"("capturedAt");
CREATE INDEX "MediaItem_kind_idx" ON "MediaItem"("kind");
CREATE UNIQUE INDEX "MediaItem_externalSource_externalId_key" ON "MediaItem"("externalSource", "externalId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
