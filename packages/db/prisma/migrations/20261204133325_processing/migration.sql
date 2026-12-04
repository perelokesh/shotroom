-- AlterTable
ALTER TABLE "Image" ADD COLUMN     "height" INTEGER,
ADD COLUMN     "processedAt" TIMESTAMP(3),
ADD COLUMN     "processingError" TEXT,
ADD COLUMN     "takenAt" TIMESTAMP(3),
ADD COLUMN     "width" INTEGER;

-- AlterTable
ALTER TABLE "ImageVersion" ADD COLUMN     "height" INTEGER,
ADD COLUMN     "width" INTEGER;
