-- AlterTable
ALTER TABLE "FileDocument" ADD COLUMN "needsReview" BOOLEAN NOT NULL DEFAULT true;

-- CreateIndex
CREATE INDEX "FileDocument_needsReview_idx" ON "FileDocument"("needsReview");
