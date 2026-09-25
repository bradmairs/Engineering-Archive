-- CreateTable
CREATE TABLE "StandardsProfile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "extendsSlug" TEXT,
    "abstract" BOOLEAN NOT NULL DEFAULT false,
    "category" TEXT,
    "jurisdiction" TEXT,
    "rulesYaml" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "StandardsDocument" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "profileId" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "storagePath" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "mimeType" TEXT,
    "description" TEXT,
    "uploadedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StandardsDocument_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "StandardsProfile" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "StandardsProfile_slug_key" ON "StandardsProfile"("slug");

-- CreateIndex
CREATE INDEX "StandardsProfile_category_idx" ON "StandardsProfile"("category");

-- CreateIndex
CREATE INDEX "StandardsProfile_jurisdiction_idx" ON "StandardsProfile"("jurisdiction");

-- CreateIndex
CREATE INDEX "StandardsDocument_profileId_idx" ON "StandardsDocument"("profileId");
