-- CreateTable
CREATE TABLE "ShareLike" (
    "shareLinkId" TEXT NOT NULL,
    "imageId" TEXT NOT NULL,
    "visitorId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShareLike_pkey" PRIMARY KEY ("shareLinkId","imageId","visitorId")
);

-- CreateIndex
CREATE INDEX "ShareLike_shareLinkId_visitorId_idx" ON "ShareLike"("shareLinkId", "visitorId");

-- AddForeignKey
ALTER TABLE "ShareLike" ADD CONSTRAINT "ShareLike_shareLinkId_fkey" FOREIGN KEY ("shareLinkId") REFERENCES "ShareLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShareLike" ADD CONSTRAINT "ShareLike_imageId_fkey" FOREIGN KEY ("imageId") REFERENCES "Image"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShareLike" ADD CONSTRAINT "ShareLike_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
