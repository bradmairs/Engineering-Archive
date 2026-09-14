-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT,
    "username" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT,
    "detail" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "SavedSearch" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "params" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_FileDocument" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "relPath" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "checksum" TEXT,
    "mimeType" TEXT,
    "category" TEXT,
    "description" TEXT,
    "importedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "modifiedAt" DATETIME NOT NULL,
    "assetId" TEXT,
    "revisionLabel" TEXT,
    "revisionOfId" TEXT,
    CONSTRAINT "FileDocument_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FileDocument_revisionOfId_fkey" FOREIGN KEY ("revisionOfId") REFERENCES "FileDocument" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_FileDocument" ("assetId", "category", "checksum", "description", "fileName", "fileSize", "id", "importedAt", "mimeType", "modifiedAt", "relPath") SELECT "assetId", "category", "checksum", "description", "fileName", "fileSize", "id", "importedAt", "mimeType", "modifiedAt", "relPath" FROM "FileDocument";
DROP TABLE "FileDocument";
ALTER TABLE "new_FileDocument" RENAME TO "FileDocument";
CREATE UNIQUE INDEX "FileDocument_relPath_key" ON "FileDocument"("relPath");
CREATE INDEX "FileDocument_assetId_idx" ON "FileDocument"("assetId");
CREATE INDEX "FileDocument_category_idx" ON "FileDocument"("category");
CREATE INDEX "FileDocument_revisionOfId_idx" ON "FileDocument"("revisionOfId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_targetType_targetId_idx" ON "AuditLog"("targetType", "targetId");

-- CreateIndex
CREATE INDEX "SavedSearch_scope_idx" ON "SavedSearch"("scope");

