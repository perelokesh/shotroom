-- CreateEnum
CREATE TYPE "ImageKind" AS ENUM ('RAW', 'JPEG');

-- CreateEnum
CREATE TYPE "ImageStatus" AS ENUM ('UPLOADING', 'UPLOADED', 'FAILED');

-- CreateEnum
CREATE TYPE "ImageVersionKind" AS ENUM ('ORIGINAL', 'JPEG_COPY', 'WEB_COPY', 'PREVIEW', 'THUMBNAIL');

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "deletedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "Image" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "originalFilename" TEXT NOT NULL,
    "kind" "ImageKind" NOT NULL,
    "status" "ImageStatus" NOT NULL DEFAULT 'UPLOADING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Image_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImageVersion" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "imageId" TEXT NOT NULL,
    "kind" "ImageVersionKind" NOT NULL,
    "storageKey" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "bytes" BIGINT NOT NULL,
    "sha256" TEXT,
    "uploadId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImageVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Image_companyId_createdAt_idx" ON "Image"("companyId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ImageVersion_storageKey_key" ON "ImageVersion"("storageKey");

-- CreateIndex
CREATE INDEX "ImageVersion_companyId_idx" ON "ImageVersion"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "ImageVersion_imageId_kind_key" ON "ImageVersion"("imageId", "kind");

-- AddForeignKey
ALTER TABLE "Image" ADD CONSTRAINT "Image_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImageVersion" ADD CONSTRAINT "ImageVersion_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImageVersion" ADD CONSTRAINT "ImageVersion_imageId_fkey" FOREIGN KEY ("imageId") REFERENCES "Image"("id") ON DELETE CASCADE ON UPDATE CASCADE;
