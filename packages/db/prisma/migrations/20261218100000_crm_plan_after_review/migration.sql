-- The CRM as the plan after the review has it (Stage 2): enquiry and project statuses, delivery,
-- money in paise, events over a range of days, roles per event, versions, actor fields, instalments
-- and idempotency keys. Written by hand around what `prisma migrate diff` produced, so existing
-- rows keep their meaning (see the comments on each step).

-- CreateEnum
CREATE TYPE "EnquirySource" AS ENUM ('MANUAL', 'REFERRAL', 'INSTAGRAM', 'OTHER');
CREATE TYPE "DeliveryStatus" AS ENUM ('AWAITING_EVENT', 'PHOTOS_IN', 'GALLERY_SENT', 'DELIVERED');
CREATE TYPE "EventStatus" AS ENUM ('SCHEDULED', 'CANCELLED');
CREATE TYPE "EventRole" AS ENUM ('LEAD', 'SECOND_SHOOTER', 'ASSISTANT', 'OTHER');
CREATE TYPE "InstalmentStatus" AS ENUM ('PENDING', 'PART_PAID', 'PAID', 'CANCELLED');

-- Enquiry: NEW stays; CONTACTED and QUOTED are both TALKING; LOST is NOT_BOOKED, which needs a
-- reason, so the ones from before say it was not recorded.
ALTER TABLE "Enquiry" ADD COLUMN "lostReason" TEXT;
UPDATE "Enquiry" SET "lostReason" = 'Not recorded' WHERE "status" = 'LOST';
CREATE TYPE "EnquiryStatus_new" AS ENUM ('NEW', 'TALKING', 'BOOKED', 'NOT_BOOKED');
ALTER TABLE "Enquiry" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Enquiry" ALTER COLUMN "status" TYPE "EnquiryStatus_new" USING (
  CASE "status"::text
    WHEN 'CONTACTED' THEN 'TALKING'
    WHEN 'QUOTED' THEN 'TALKING'
    WHEN 'LOST' THEN 'NOT_BOOKED'
    ELSE "status"::text
  END
)::"EnquiryStatus_new";
ALTER TYPE "EnquiryStatus" RENAME TO "EnquiryStatus_old";
ALTER TYPE "EnquiryStatus_new" RENAME TO "EnquiryStatus";
DROP TYPE "EnquiryStatus_old";
ALTER TABLE "Enquiry" ALTER COLUMN "status" SET DEFAULT 'NEW';

ALTER TABLE "Enquiry" ADD COLUMN "createdById" TEXT,
ADD COLUMN "followUpAt" DATE,
ADD COLUMN "quoteAmountPaise" INTEGER,
ADD COLUMN "requestedDates" TEXT,
ADD COLUMN "source" "EnquirySource" NOT NULL DEFAULT 'MANUAL',
ADD COLUMN "updatedById" TEXT,
ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "Enquiry" ADD CONSTRAINT "Enquiry_quote_not_negative" CHECK ("quoteAmountPaise" IS NULL OR "quoteAmountPaise" >= 0);
ALTER TABLE "Enquiry" ADD CONSTRAINT "Enquiry_not_booked_has_reason" CHECK ("status" <> 'NOT_BOOKED' OR "lostReason" IS NOT NULL);
CREATE INDEX "Enquiry_companyId_followUpAt_idx" ON "Enquiry"("companyId", "followUpAt");

-- Project: the booking (status) and the photos (deliveryStatus) are two things now.
-- PLANNED: confirmed, waiting for the event. IN_PROGRESS: confirmed, photos in. DELIVERED:
-- completed and delivered. The imported project holds finished work: completed and delivered.
ALTER TABLE "Project" ADD COLUMN "deliveryStatus" "DeliveryStatus" NOT NULL DEFAULT 'AWAITING_EVENT';
UPDATE "Project" SET "deliveryStatus" = 'PHOTOS_IN' WHERE "status" = 'IN_PROGRESS';
UPDATE "Project" SET "deliveryStatus" = 'DELIVERED' WHERE "status" = 'DELIVERED' OR "isImported";
CREATE TYPE "ProjectStatus_new" AS ENUM ('CONFIRMED', 'COMPLETED', 'CANCELLED');
ALTER TABLE "Project" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Project" ALTER COLUMN "status" TYPE "ProjectStatus_new" USING (
  CASE
    WHEN "isImported" THEN 'COMPLETED'
    WHEN "status"::text = 'DELIVERED' THEN 'COMPLETED'
    WHEN "status"::text = 'CANCELLED' THEN 'CANCELLED'
    ELSE 'CONFIRMED'
  END
)::"ProjectStatus_new";
ALTER TYPE "ProjectStatus" RENAME TO "ProjectStatus_old";
ALTER TYPE "ProjectStatus_new" RENAME TO "ProjectStatus";
DROP TYPE "ProjectStatus_old";
ALTER TABLE "Project" ALTER COLUMN "status" SET DEFAULT 'CONFIRMED';

ALTER TABLE "Project" ADD COLUMN "cancelledAt" TIMESTAMP(3),
ADD COLUMN "createdById" TEXT,
ADD COLUMN "deliveryDueDate" DATE,
ADD COLUMN "retainUntil" DATE,
ADD COLUMN "totalPaise" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "updatedById" TEXT,
ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "Project" ADD CONSTRAINT "Project_total_not_negative" CHECK ("totalPaise" >= 0);
CREATE INDEX "Project_companyId_deliveryStatus_idx" ON "Project"("companyId", "deliveryStatus");

-- What the system would have set already: photos in, then a gallery sent (a live link).
UPDATE "Project" p SET "deliveryStatus" = 'PHOTOS_IN'
WHERE p."deliveryStatus" = 'AWAITING_EVENT'
  AND EXISTS (SELECT 1 FROM "Image" i WHERE i."projectId" = p."id" AND i."status" = 'UPLOADED' AND i."deletedAt" IS NULL);
UPDATE "Project" p SET "deliveryStatus" = 'GALLERY_SENT'
WHERE p."deliveryStatus" IN ('AWAITING_EVENT', 'PHOTOS_IN')
  AND EXISTS (
    SELECT 1 FROM "ShareLink" l
    WHERE l."projectId" = p."id" AND l."revokedAt" IS NULL AND (l."expiresAt" IS NULL OR l."expiresAt" > now())
  );

-- Event: a range of days. dateTo is the last day of the old (date, days).
ALTER TABLE "Event" ADD COLUMN "dateTo" DATE;
UPDATE "Event" SET "dateTo" = "date" + ("days" - 1) WHERE "date" IS NOT NULL;
ALTER TABLE "Event" DROP COLUMN "days";
ALTER TABLE "Event" ADD COLUMN "createdById" TEXT,
ADD COLUMN "status" "EventStatus" NOT NULL DEFAULT 'SCHEDULED',
ADD COLUMN "updatedById" TEXT,
ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "Event" ADD CONSTRAINT "Event_dates_in_order" CHECK (
  ("date" IS NULL AND "dateTo" IS NULL) OR ("date" IS NOT NULL AND "dateTo" IS NOT NULL AND "dateTo" >= "date")
);

-- Kept for 30 days after the last event's last day.
UPDATE "Project" p SET "retainUntil" = e."lastDay" + 30
FROM (
  SELECT "projectId", max("dateTo") AS "lastDay" FROM "Event"
  WHERE "deletedAt" IS NULL AND "status" = 'SCHEDULED' AND "dateTo" IS NOT NULL
  GROUP BY "projectId"
) e
WHERE e."projectId" = p."id";

-- EventPhotographer.role: free text becomes one of four.
ALTER TABLE "EventPhotographer" ADD COLUMN "role_new" "EventRole";
UPDATE "EventPhotographer" SET "role_new" = (
  CASE
    WHEN lower(trim("role")) IN ('lead', 'main', 'lead photographer') THEN 'LEAD'
    WHEN lower(trim("role")) IN ('second', 'second shooter', 'second_shooter', 'second photographer') THEN 'SECOND_SHOOTER'
    WHEN lower(trim("role")) IN ('assistant', 'helper') THEN 'ASSISTANT'
    ELSE 'OTHER'
  END
)::"EventRole"
WHERE "role" IS NOT NULL AND trim("role") <> '';
ALTER TABLE "EventPhotographer" DROP COLUMN "role";
ALTER TABLE "EventPhotographer" RENAME COLUMN "role_new" TO "role";

-- Photographer: "second shooter" is a part on an event now, not a profession; everyone has at
-- least one profession.
UPDATE "Photographer" SET "professions" = (
  SELECT coalesce(array_agg(DISTINCT p ORDER BY p), ARRAY[]::TEXT[])
  FROM unnest(array_replace("professions", 'SECOND_SHOOTER', 'PHOTOGRAPHER')) AS p
);
UPDATE "Photographer" SET "professions" = ARRAY['PHOTOGRAPHER']::TEXT[] WHERE cardinality("professions") = 0;
ALTER TABLE "Photographer" ADD COLUMN "createdById" TEXT,
ADD COLUMN "deletedAt" TIMESTAMP(3),
ADD COLUMN "updatedById" TEXT,
ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;

-- Client
ALTER TABLE "Client" ADD COLUMN "createdById" TEXT,
ADD COLUMN "deletedAt" TIMESTAMP(3),
ADD COLUMN "notes" TEXT,
ADD COLUMN "updatedById" TEXT,
ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;

-- Instalment
CREATE TABLE "Instalment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "dueDate" DATE NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "status" "InstalmentStatus" NOT NULL DEFAULT 'PENDING',
    "paidAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Instalment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Instalment_amount_positive" CHECK ("amountPaise" > 0),
    CONSTRAINT "Instalment_number_positive" CHECK ("number" > 0)
);
CREATE INDEX "Instalment_companyId_dueDate_idx" ON "Instalment"("companyId", "dueDate");
CREATE UNIQUE INDEX "Instalment_projectId_number_key" ON "Instalment"("projectId", "number");
ALTER TABLE "Instalment" ADD CONSTRAINT "Instalment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Instalment" ADD CONSTRAINT "Instalment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- IdempotencyKey
CREATE TABLE "IdempotencyKey" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "bodyHash" TEXT NOT NULL,
    "statusCode" INTEGER NOT NULL,
    "response" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "IdempotencyKey_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "IdempotencyKey_expiresAt_idx" ON "IdempotencyKey"("expiresAt");
CREATE UNIQUE INDEX "IdempotencyKey_companyId_scope_key_key" ON "IdempotencyKey"("companyId", "scope", "key");
ALTER TABLE "IdempotencyKey" ADD CONSTRAINT "IdempotencyKey_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
