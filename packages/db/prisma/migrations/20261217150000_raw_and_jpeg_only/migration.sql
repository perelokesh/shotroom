-- RAW and JPEG only (ADR 0019): the phone-format kind leaves ImageKind.
--
-- This refuses to run while any photo of that kind exists, deleted ones included. What happens to
-- such photos is open question 2 of the roadmap, for the owner to answer. Once the answer has been
-- carried out (for example, the photos deleted and purged), no such row is left and this runs.
DO $$
DECLARE
  found integer;
BEGIN
  SELECT count(*) INTO found FROM "Image" WHERE "kind"::text = 'HEIC';
  IF found > 0 THEN
    RAISE EXCEPTION
      'RAW and JPEG only: % photo(s) still have the HEIC kind, so it cannot be removed.', found
      USING HINT = 'What happens to these photos is open question 2 of the roadmap. Once the owner has answered and the answer is carried out, no HEIC photo is left and this migration runs. Nothing was changed.';
  END IF;
END $$;

-- Postgres cannot drop a value from an enum, so the type is made again without it.
ALTER TYPE "ImageKind" RENAME TO "ImageKind_old";
CREATE TYPE "ImageKind" AS ENUM ('RAW', 'JPEG');
ALTER TABLE "Image" ALTER COLUMN "kind" TYPE "ImageKind" USING ("kind"::text::"ImageKind");
DROP TYPE "ImageKind_old";
