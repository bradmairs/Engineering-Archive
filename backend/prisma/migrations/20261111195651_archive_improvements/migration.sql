-- AlterTable
ALTER TABLE "FileDocument" ADD COLUMN "deletedAt" DATETIME;
ALTER TABLE "FileDocument" ADD COLUMN "thumbnailPath" TEXT;
ALTER TABLE "FileDocument" ADD COLUMN "thumbnailTriedAt" DATETIME;

-- AlterTable
ALTER TABLE "MediaItem" ADD COLUMN "notes" TEXT;

-- AlterTable
ALTER TABLE "StandardsDocument" ADD COLUMN "pageCount" INTEGER;
ALTER TABLE "StandardsDocument" ADD COLUMN "textExtractedAt" DATETIME;

-- CreateTable
CREATE TABLE "StandardsDocumentPage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "documentId" TEXT NOT NULL,
    "page" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    CONSTRAINT "StandardsDocumentPage_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "StandardsDocument" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Defect" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "severity" TEXT NOT NULL DEFAULT 'medium',
    "status" TEXT NOT NULL DEFAULT 'open',
    "assetId" TEXT,
    "mediaItemId" TEXT,
    "lat" REAL,
    "lon" REAL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "resolvedAt" DATETIME,
    "createdBy" TEXT,
    CONSTRAINT "Defect_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Defect_mediaItemId_fkey" FOREIGN KEY ("mediaItemId") REFERENCES "MediaItem" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "NotificationState" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "value" TEXT NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "StandardsDocumentPage_documentId_page_key" ON "StandardsDocumentPage"("documentId", "page");

-- CreateIndex
CREATE INDEX "Defect_assetId_idx" ON "Defect"("assetId");

-- CreateIndex
CREATE INDEX "Defect_mediaItemId_idx" ON "Defect"("mediaItemId");

-- CreateIndex
CREATE INDEX "Defect_status_idx" ON "Defect"("status");

-- CreateIndex
CREATE INDEX "FileDocument_deletedAt_idx" ON "FileDocument"("deletedAt");
