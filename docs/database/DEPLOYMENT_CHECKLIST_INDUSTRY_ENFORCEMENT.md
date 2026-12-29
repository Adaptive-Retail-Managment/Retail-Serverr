# Deployment Checklist: Industry-Specific Category and Brand Enforcement

**Migration:** 20261230000747_add_industry_category_brand_enforcement
**Date:** _______________
**Deployer:** _______________

## Pre-Deployment

- [ ] Review migration SQL file
- [ ] Review backfill SQL file
- [ ] Take database backup
- [ ] Verify backup integrity
- [ ] Check current migration status
- [ ] Validate schema consistency (no drift)
- [ ] Review integration test results
- [ ] Notify stakeholders of deployment window
- [ ] Prepare rollback plan

## Deployment

- [ ] Deploy application code to production
- [ ] Set DATABASE_URL environment variable
- [ ] Apply migration: `migrate deploy`
- [ ] Verify migration success in logs
- [ ] Run backfill script
- [ ] Verify backfill completed without errors

## Post-Deployment Verification

### Database Checks
- [ ] Verify `Category.categoryKey` column exists
- [ ] Verify `Brand.brandKey` column exists
- [ ] Verify `IndustryCategory` table exists
- [ ] Verify all indexes created
- [ ] Run data integrity queries
- [ ] Check for orphaned categoryKey/brandKey values

### Application Checks
- [ ] Verify application starts successfully
- [ ] Check application logs for errors
- [ ] Verify industry seed service runs
- [ ] Test product creation with valid category
- [ ] Test product creation with invalid category (should fail)
- [ ] Test product creation with custom brand
- [ ] Test product creation with industry brand

### Monitoring
- [ ] Monitor error rates for 15 minutes
- [ ] Monitor database performance
- [ ] Check application response times
- [ ] Verify no increase in 400 errors

## Rollback (if needed)

- [ ] Document reason for rollback
- [ ] Execute rollback procedure
- [ ] Verify system stability after rollback
- [ ] Post-mortem analysis scheduled

## Sign-off

**Deployer Signature:** _______________
**Date/Time:** _______________

**Reviewer Signature:** _______________
**Date/Time:** _______________

## Notes

_________________________________________________________________________

_________________________________________________________________________

_________________________________________________________________________
