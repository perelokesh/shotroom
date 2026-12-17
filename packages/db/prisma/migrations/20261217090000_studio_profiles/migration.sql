-- How each studio presents itself to clients. One profile per studio.
--
-- The table Prisma generated, then a backfill: every existing studio gets a profile named after it,
-- with its owner's account email as the contact for replies.

-- CreateTable
CREATE TABLE "StudioProfile" (
    "companyId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "tagline" TEXT,
    "accentColor" TEXT,
    "logoKey" TEXT,
    "logoUploadKey" TEXT,
    "contactEmail" TEXT,
    "contactPhone" TEXT,
    "website" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudioProfile_pkey" PRIMARY KEY ("companyId")
);

-- AddForeignKey
ALTER TABLE "StudioProfile" ADD CONSTRAINT "StudioProfile_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill: one profile per studio, deleted studios included (they can be restored).
INSERT INTO "StudioProfile" ("companyId", "displayName", "contactEmail", "createdAt", "updatedAt")
SELECT
    c."id",
    c."name",
    (
        SELECT u."email"
        FROM "Membership" m
        JOIN "User" u ON u."id" = m."userId"
        WHERE m."companyId" = c."id" AND m."role" = 'OWNER'
        ORDER BY m."createdAt"
        LIMIT 1
    ),
    now(),
    now()
FROM "Company" c;
