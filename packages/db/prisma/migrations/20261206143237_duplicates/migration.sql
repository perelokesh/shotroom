-- AlterTable
ALTER TABLE "Image" ADD COLUMN     "duplicateOfId" TEXT;

-- CreateIndex
CREATE INDEX "ImageVersion_companyId_sha256_idx" ON "ImageVersion"("companyId", "sha256");

-- AddForeignKey
ALTER TABLE "Image" ADD CONSTRAINT "Image_duplicateOfId_fkey" FOREIGN KEY ("duplicateOfId") REFERENCES "Image"("id") ON DELETE SET NULL ON UPDATE CASCADE;
