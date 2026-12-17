-- AlterTable
ALTER TABLE "Client" ADD COLUMN     "phone" TEXT;

-- AlterTable
ALTER TABLE "Photographer" ADD COLUMN     "professions" TEXT[] DEFAULT ARRAY[]::TEXT[];
