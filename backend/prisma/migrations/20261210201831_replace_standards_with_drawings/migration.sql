/*
  Warnings:

  - You are about to drop the `StandardsDocument` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `StandardsProfile` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropTable
PRAGMA foreign_keys=off;
DROP TABLE "StandardsDocument";
PRAGMA foreign_keys=on;

-- DropTable
PRAGMA foreign_keys=off;
DROP TABLE "StandardsProfile";
PRAGMA foreign_keys=on;

-- CreateTable
CREATE TABLE "Drawing" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "drawingNumber" TEXT,
    "title" TEXT NOT NULL,
    "revision" TEXT,
    "discipline" TEXT,
    "status" TEXT,
    "drawingDate" DATETIME,
    "description" TEXT,
    "lat" REAL,
    "lon" REAL,
    "address" TEXT,
    "fileId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Drawing_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "FileDocument" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "_AssetTypeToDrawing" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,
    CONSTRAINT "_AssetTypeToDrawing_A_fkey" FOREIGN KEY ("A") REFERENCES "AssetType" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "_AssetTypeToDrawing_B_fkey" FOREIGN KEY ("B") REFERENCES "Drawing" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "_AssetToDrawing" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,
    CONSTRAINT "_AssetToDrawing_A_fkey" FOREIGN KEY ("A") REFERENCES "Asset" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "_AssetToDrawing_B_fkey" FOREIGN KEY ("B") REFERENCES "Drawing" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Drawing_fileId_key" ON "Drawing"("fileId");

-- CreateIndex
CREATE INDEX "Drawing_drawingNumber_idx" ON "Drawing"("drawingNumber");

-- CreateIndex
CREATE UNIQUE INDEX "_AssetTypeToDrawing_AB_unique" ON "_AssetTypeToDrawing"("A", "B");

-- CreateIndex
CREATE INDEX "_AssetTypeToDrawing_B_index" ON "_AssetTypeToDrawing"("B");

-- CreateIndex
CREATE UNIQUE INDEX "_AssetToDrawing_AB_unique" ON "_AssetToDrawing"("A", "B");

-- CreateIndex
CREATE INDEX "_AssetToDrawing_B_index" ON "_AssetToDrawing"("B");
