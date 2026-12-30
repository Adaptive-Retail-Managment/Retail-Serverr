# Production Deployment Guide: Industry-Specific Category and Brand Enforcement

**Migration:** `20261230000747_add_industry_category_brand_enforcement`
**Date:** 2026-12-30
**Impact:** Adds industry-specific enforcement to categories and brands

## Overview

This migration enforces industry-specific categorization and branding across all four business types (GROCERY, FASHION, PHARMACY, COSMETICS). It adds:

1. `categoryKey` field to `Category` table
2. `brandKey` field to `Brand` table
3. New `IndustryCategory` reference table
4. Validation logic to prevent cross-industry usage

## Pre-Deployment Checklist

### 1. Database Backup

```bash
# Take a full backup before deployment
pg_dump -h <production-host> -U <user> -d adaptive_retail > backup_$(date +%Y%m%d_%H%M%S).sql

# Verify backup integrity
pg_restore --list backup_$(date +%Y%m%d_%H%M%S).sql
```

### 2. Verify Migration Status

```bash
# Check current migration state
node apps/api/node_modules/prisma/build/index.js migrate status \
  --schema apps/api/prisma/schema.prisma
```

### 3. Review Migration Files

- [ ] `apps/api/prisma/migrations/20261230000747_add_industry_category_brand_enforcement/migration.sql`
- [ ] `apps/api/prisma/migrations/MANUAL_backfill_category_brand_keys.sql`

### 4. Validate Schema Consistency

```bash
# Ensure no drift between schema and migrations
node apps/api/node_modules/prisma/build/index.js migrate diff \
  --from-migrations apps/api/prisma/migrations \
  --to-schema-datamodel apps/api/prisma/schema.prisma \
  --shadow-database-url "$SHADOW_DATABASE_URL" \
  --exit-code
```

## Deployment Steps

### Step 1: Deploy Application Code

Deploy the new application code with:

- Updated schema (`schema.prisma`)
- Validation logic in `ProductService`
- Seed service updates in `IndustrySeedService`
- Integration tests

### Step 2: Apply Migration

```bash
# Set production DATABASE_URL
export DATABASE_URL="postgresql://<user>:<password>@<host>:<port>/<database>?schema=public"

# Apply migration
node apps/api/node_modules/prisma/build/index.js migrate deploy \
  --schema apps/api/prisma/schema.prisma
```

### Step 3: Run Backfill Script

```bash
# Connect to production database
psql -h <host> -U <user> -d adaptive_retail

# Run the backfill script
\i apps/api/prisma/migrations/MANUAL_backfill_category_brand_keys.sql
```

### Step 4: Verify Backfill Results

```sql
-- Check categories with categoryKey populated
SELECT COUNT(*) as total_categories,
       COUNT(categoryKey) as with_category_key,
       COUNT(*) - COUNT(categoryKey) as without_category_key
FROM "Category";

-- Check brands with brandKey populated
SELECT COUNT(*) as total_brands,
       COUNT(brandKey) as with_brand_key,
       COUNT(*) - COUNT(brandKey) as without_brand_key
FROM "Brand";

-- Verify IndustryCategory table is populated
SELECT industry, COUNT(*) as category_count
FROM "IndustryCategory"
WHERE isActive = true
GROUP BY industry;
```

### Step 5: Verify Application Health

```bash
# Check application logs for any errors
# Verify that industry seed service runs successfully on startup
# Test product creation with categories and brands
```

## Post-Deployment Verification

### 1. Database Constraints

```sql
-- Verify new columns exist
\d "Category"
\d "Brand"

-- Verify IndustryCategory table exists
\d "IndustryCategory"

-- Verify indexes exist
SELECT indexname FROM pg_indexes
WHERE indexname IN (
  'Category_businessId_categoryKey_idx',
  'Brand_businessId_brandKey_idx',
  'IndustryCategory_industry_key_key',
  'IndustryCategory_industry_parentKey_sortOrder_idx',
  'IndustryCategory_industry_isActive_idx'
);
```

### 2. Data Integrity

```sql
-- Ensure all categories have valid categoryKey or are custom
SELECT c.id, c.name, c.categoryKey, b.type
FROM "Category" c
JOIN "Business" b ON c."businessId" = b.id
WHERE c."categoryKey" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "IndustryCategory" ic
    WHERE ic.industry = b.type
      AND ic.key = c."categoryKey"
      AND ic."isActive" = true
  );

-- Ensure all brands with brandKey have valid reference
SELECT br.id, br.name, br."brandKey", b.type
FROM "Brand" br
JOIN "Business" b ON br."businessId" = b.id
WHERE br."brandKey" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "IndustryBrandReference" ibr
    WHERE ibr.industry = b.type
      AND ibr.key = br."brandKey"
      AND ibr."isActive" = true
  );
```

### 3. Application Functionality

- [ ] Product creation with valid category succeeds
- [ ] Product creation with invalid categoryKey fails (400 error)
- [ ] Product creation with custom brand (no brandKey) succeeds
- [ ] Product creation with cross-industry brandKey fails (400 error)
- [ ] Industry seed service runs without errors on startup

## Rollback Plan

If critical issues are detected:

### Option 1: Application Rollback Only

If the application code has issues but migration is safe:

1. Roll back application code to previous version
2. The database changes are backward compatible (new columns are nullable)

### Option 2: Full Rollback

If database migration causes issues:

1. Restore from pre-deployment backup
2. **WARNING:** This will lose all data changes made after the backup

### Option 3: Forward Fix

If migration is partially applied:

1. Do NOT attempt to roll back the migration
2. Write a corrective migration to address the issue
3. Follow standard migration approval process

## Known Limitations

1. **Nullable Fields:** `categoryKey` and `brandKey` are nullable to allow custom categories/brands. This means not all records will have industry-specific keys after backfill.

2. **Backfill Completeness:** The backfill script only matches exact name/key matches. Custom categories and brands that don't match industry references will remain without keys (this is intentional and allowed).

3. **Validation Enforcement:** The application-level validation only enforces keys when they are set. Custom categories/brands without keys are still allowed.

## Monitoring

After deployment, monitor:

1. **Application Logs:** Look for errors related to category/brand validation
2. **Error Rates:** Track 400 errors on product creation endpoints
3. **Seed Service Logs:** Ensure industry seed service completes successfully
4. **Database Performance:** Monitor query performance on new indexes

## Support Contacts

- **Database Administrator:** [Contact info]
- **Engineering Lead:** [Contact info]
- **Platform Owner:** [Contact info]

## References

- [Database Migration Strategy](DATABASE_MIGRATION_AND_SEED_STRATEGY.md)
- [Prisma Schema Guide](PRISMA_SCHEMA_GUIDE.md)
- [Inventory and Financial Integrity](INVENTORY_AND_FINANCIAL_DATA_INTEGRITY.md)
