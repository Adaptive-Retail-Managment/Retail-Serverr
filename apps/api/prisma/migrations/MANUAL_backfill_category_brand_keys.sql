-- Manual backfill script to populate categoryKey and brandKey for existing data
-- This should be run after the migration is applied
-- Run this script once per database to backfill existing data

-- Backfill categoryKey for existing categories
-- Set categoryKey = slug where it matches an IndustryCategory for the business's industry
UPDATE "Category" c
SET "categoryKey" = c.slug
FROM "Business" b
WHERE c."businessId" = b.id
  AND c."categoryKey" IS NULL
  AND EXISTS (
    SELECT 1 FROM "IndustryCategory" ic
    WHERE ic.industry = b.type
      AND ic.key = c.slug
      AND ic."isActive" = true
  );

-- Backfill brandKey for existing brands
-- Set brandKey by matching normalized brand name with IndustryBrandReference
UPDATE "Brand" br
SET "brandKey" = ibr.key
FROM "Business" b, "IndustryBrandReference" ibr
WHERE br."businessId" = b.id
  AND br."brandKey" IS NULL
  AND ibr.industry = b.type
  AND ibr."normalizedName" = LOWER(TRIM(br.name))
  AND ibr."isActive" = true;
