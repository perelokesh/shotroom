-- The accent colour suggested from the studio's logo. Set by the worker when it resizes a logo;
-- galleries use it while the owner has not picked an accent of their own.
ALTER TABLE "StudioProfile" ADD COLUMN "suggestedAccent" TEXT;
