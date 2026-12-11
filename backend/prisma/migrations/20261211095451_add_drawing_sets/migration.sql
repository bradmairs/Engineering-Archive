-- CreateTable
CREATE TABLE "DrawingSet" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'processing',
    "sheetCount" INTEGER NOT NULL DEFAULT 0,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "aiNamed" BOOLEAN NOT NULL DEFAULT false,
    "error" TEXT,
    "fileId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "DrawingSet_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "FileDocument" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Drawing" (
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
    "setId" TEXT,
    "sheetNumber" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Drawing_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "FileDocument" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Drawing_setId_fkey" FOREIGN KEY ("setId") REFERENCES "DrawingSet" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Drawing" ("address", "createdAt", "description", "discipline", "drawingDate", "drawingNumber", "fileId", "id", "lat", "lon", "revision", "status", "title", "updatedAt") SELECT "address", "createdAt", "description", "discipline", "drawingDate", "drawingNumber", "fileId", "id", "lat", "lon", "revision", "status", "title", "updatedAt" FROM "Drawing";
DROP TABLE "Drawing";
ALTER TABLE "new_Drawing" RENAME TO "Drawing";
CREATE UNIQUE INDEX "Drawing_fileId_key" ON "Drawing"("fileId");
CREATE INDEX "Drawing_drawingNumber_idx" ON "Drawing"("drawingNumber");
CREATE INDEX "Drawing_setId_idx" ON "Drawing"("setId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "DrawingSet_fileId_key" ON "DrawingSet"("fileId");
