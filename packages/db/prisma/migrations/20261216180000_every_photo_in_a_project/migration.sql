-- Every photo belongs to a project, and so does every share link.
--
-- The SQL Prisma generated, split around a backfill so it runs on a database that already has
-- photos and links:
--   1. Add the new columns, nullable.
--   2. Make one "Imported photos" project per studio, and put every photo and link without a
--      project in it. A photo already under an event takes that event's project.
--   3. Make the columns NOT NULL and add the keys.
-- A migration runs in one transaction: if any step fails, nothing changes.

-- 1. Nullable first ---------------------------------------------------------------------------

ALTER TABLE "Project" ADD COLUMN "isImported" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "clientId" DROP NOT NULL;

ALTER TABLE "Image" ADD COLUMN "projectId" TEXT;

-- 2. Backfill ---------------------------------------------------------------------------------

INSERT INTO "Project" ("id", "companyId", "name", "isImported", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, c."id", 'Imported photos', true, now(), now()
FROM "Company" c;

-- A photo under an event belongs to that event's project (so the (eventId, projectId) key holds).
UPDATE "Image" i
SET "projectId" = e."projectId"
FROM "Event" e
WHERE i."eventId" = e."id" AND i."projectId" IS NULL;

UPDATE "Image" i
SET "projectId" = p."id"
FROM "Project" p
WHERE p."companyId" = i."companyId" AND p."isImported" AND i."projectId" IS NULL;

UPDATE "ShareLink" s
SET "projectId" = p."id"
FROM "Project" p
WHERE p."companyId" = s."companyId" AND p."isImported" AND s."projectId" IS NULL;

-- 3. NOT NULL and keys ------------------------------------------------------------------------

ALTER TABLE "Image" DROP CONSTRAINT "Image_eventId_fkey";
ALTER TABLE "Project" DROP CONSTRAINT "Project_clientId_fkey";
ALTER TABLE "ShareLink" DROP CONSTRAINT "ShareLink_projectId_fkey";

ALTER TABLE "Image" ALTER COLUMN "projectId" SET NOT NULL;
ALTER TABLE "ShareLink" ALTER COLUMN "projectId" SET NOT NULL;

CREATE UNIQUE INDEX "Event_id_projectId_key" ON "Event"("id", "projectId");
CREATE INDEX "Image_projectId_createdAt_idx" ON "Image"("projectId", "createdAt");

ALTER TABLE "Image" ADD CONSTRAINT "Image_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- No ON DELETE or ON UPDATE action: the database never changes a photo's project through its event.
ALTER TABLE "Image" ADD CONSTRAINT "Image_eventId_projectId_fkey" FOREIGN KEY ("eventId", "projectId") REFERENCES "Event"("id", "projectId") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "ShareLink" ADD CONSTRAINT "ShareLink_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Project" ADD CONSTRAINT "Project_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;
