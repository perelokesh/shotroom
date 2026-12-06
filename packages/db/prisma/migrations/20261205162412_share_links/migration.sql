-- CreateEnum
CREATE TYPE "DownloadQuality" AS ENUM ('ORIGINAL', 'JPEG_COPY', 'WEB_COPY');

-- CreateTable
CREATE TABLE "ShareLink" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "downloads" "DownloadQuality"[] DEFAULT ARRAY['ORIGINAL', 'JPEG_COPY', 'WEB_COPY']::"DownloadQuality"[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShareLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShareLinkImage" (
    "shareLinkId" TEXT NOT NULL,
    "imageId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "ShareLinkImage_pkey" PRIMARY KEY ("shareLinkId","imageId")
);

-- CreateIndex
CREATE INDEX "ShareLink_companyId_createdAt_idx" ON "ShareLink"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "ShareLinkImage_imageId_idx" ON "ShareLinkImage"("imageId");

-- AddForeignKey
ALTER TABLE "ShareLink" ADD CONSTRAINT "ShareLink_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShareLink" ADD CONSTRAINT "ShareLink_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShareLinkImage" ADD CONSTRAINT "ShareLinkImage_shareLinkId_fkey" FOREIGN KEY ("shareLinkId") REFERENCES "ShareLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShareLinkImage" ADD CONSTRAINT "ShareLinkImage_imageId_fkey" FOREIGN KEY ("imageId") REFERENCES "Image"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShareLinkImage" ADD CONSTRAINT "ShareLinkImage_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
