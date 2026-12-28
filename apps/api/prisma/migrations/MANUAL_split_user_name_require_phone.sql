-- Migration: Split fullName into firstName and lastName, make phone required
-- This migration updates the User schema to support first/last name separation
-- and makes phone number a required field for registration.

BEGIN;

-- Add new columns for first and last name
ALTER TABLE "User" ADD COLUMN "firstName" VARCHAR(100);
ALTER TABLE "User" ADD COLUMN "lastName" VARCHAR(100);

-- Migrate existing fullName data to firstName and lastName
-- Split on first space: first word = firstName, rest = lastName
UPDATE "User"
SET
  "firstName" = SUBSTRING("fullName" FROM 1 FOR POSITION(' ' IN "fullName") - 1),
  "lastName" = SUBSTRING("fullName" FROM POSITION(' ' IN "fullName") + 1)
WHERE "fullName" LIKE '% %';

-- For names without spaces, put everything in firstName
UPDATE "User"
SET "firstName" = "fullName"
WHERE "firstName" IS NULL;

-- Make firstName and lastName NOT NULL after migration
ALTER TABLE "User" ALTER COLUMN "firstName" SET NOT NULL;
ALTER TABLE "User" ALTER COLUMN "lastName" SET NOT NULL;

-- Make phone required (NOT NULL)
ALTER TABLE "User" ALTER COLUMN "phone" SET NOT NULL;

-- Drop the old fullName column
ALTER TABLE "User" DROP COLUMN "fullName";

COMMIT;

-- Verification queries:
-- SELECT id, email, "firstName", "lastName", phone FROM "User" LIMIT 10;
-- SELECT COUNT(*) FROM "User" WHERE "firstName" IS NULL OR "lastName" IS NULL;
-- SELECT COUNT(*) FROM "User" WHERE phone IS NULL;
