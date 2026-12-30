# Industry-Specific Category and Brand Enforcement - Summary

## Quick Reference

**Migration ID:** `20261230000747_add_industry_category_brand_enforcement`
**Status:** Ready for Production Deployment
**Breaking Changes:** No (backward compatible)
**Downtime Required:** No (migration is additive)

## What Changed

### Database Schema

- Added `categoryKey` (VARCHAR(120), nullable) to `Category` table
- Added `brandKey` (VARCHAR(80), nullable) to `Brand` table
- Created `IndustryCategory` reference table
- Added indexes for efficient lookups

### Application Logic

- Added validation in `ProductService` to enforce industry-specific categories
- Added validation in `ProductService` to enforce industry-specific brands
- Updated `IndustrySeedService` to seed industry categories
- Updated `ensureBrand()` to auto-assign `brandKey` when matching industry reference

### Behavior Changes

1. **Categories:** Must have a `categoryKey` that matches an `IndustryCategory` for the business's industry
2. **Brands:** Can be custom (no `brandKey`) or reference-based (with `brandKey` matching the business's industry)
3. **Auto-assignment:** When creating a brand, if the name matches an industry reference, `brandKey` is auto-assigned

## Deployment Commands

```bash
# 1. Apply migration
node apps/api/node_modules/prisma/build/index.js migrate deploy \
  --schema apps/api/prisma/schema.prisma

# 2. Run backfill script (one-time)
psql -h <host> -U <user> -d adaptive_retail \
  -f apps/api/prisma/migrations/MANUAL_backfill_category_brand_keys.sql
```

## Verification Queries

```sql
-- Check migration status
SELECT * FROM "_prisma_migrations"
WHERE migration_name = '20261230000747_add_industry_category_brand_enforcement';

-- Verify new columns
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_name IN ('Category', 'Brand')
  AND column_name LIKE '%Key';

-- Verify IndustryCategory data
SELECT industry, COUNT(*) as count
FROM "IndustryCategory"
WHERE isActive = true
GROUP BY industry;
```

## Rollback Plan

**Application Rollback:** Safe - new columns are nullable
**Database Rollback:** Requires restore from backup (not recommended unless critical)

## Documentation

- Full deployment guide: [PRODUCTION_DEPLOYMENT_GUIDE_INDUSTRY_ENFORCEMENT.md](PRODUCTION_DEPLOYMENT_GUIDE_INDUSTRY_ENFORCEMENT.md)
- Migration strategy: [DATABASE_MIGRATION_AND_SEED_STRATEGY.md](DATABASE_MIGRATION_AND_SEED_STRATEGY.md)
- Schema: [apps/api/prisma/schema.prisma](../../apps/api/prisma/schema.prisma)

## Testing

Integration tests added in:

- `apps/api/test/integration/products.integration-spec.ts`

Test coverage includes:

- Category with industry-specific key validation
- Cross-industry category rejection
- Custom brand allowance
- Brand auto-assignment from industry reference
- Cross-industry brand rejection
