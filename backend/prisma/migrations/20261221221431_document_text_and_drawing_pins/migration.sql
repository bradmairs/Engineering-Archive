-- AlterTable
ALTER TABLE "FileDocument" ADD COLUMN "textCheckedAt" DATETIME;

-- CreateTable
CREATE TABLE "DrawingPin" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "drawingId" TEXT NOT NULL,
    "page" INTEGER NOT NULL DEFAULT 1,
    "x" REAL NOT NULL,
    "y" REAL NOT NULL,
    "text" TEXT NOT NULL DEFAULT '',
    "mediaId" TEXT,
    "resolved" BOOLEAN NOT NULL DEFAULT false,
    "createdBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DrawingPin_drawingId_fkey" FOREIGN KEY ("drawingId") REFERENCES "Drawing" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "DrawingPin_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "MediaItem" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "DrawingPin_drawingId_idx" ON "DrawingPin"("drawingId");

-- CreateIndex
CREATE INDEX "DrawingPin_mediaId_idx" ON "DrawingPin"("mediaId");
