-- MODERNMANAGE Role Structure Migration
-- Removes the BUSINESS_ADMIN role and remaps every reference:
-- memberships, invitations (all statuses) and business-scoped role rows.
--
-- IMPORTANT: This is a DATA migration that must be run manually BEFORE
-- running the new seed script. Every statement is idempotent: re-running
-- the script after a completed migration is a no-op.
--
-- Strategy: Convert existing BUSINESS_ADMIN memberships to the system OWNER
-- role since BUSINESS_ADMIN had broad administrative permissions.

-- 1) Convert all BUSINESS_ADMIN memberships to the system OWNER role.
--    Scoped-role references (roleBusinessId) are cleared because the system
--    OWNER role is not business-scoped.
UPDATE "Membership" m
SET "roleId" = owner_role.id,
    "roleBusinessId" = NULL,
    "authorizationVersion" = m."authorizationVersion" + 1,
    "updatedAt" = NOW()
FROM "Role" admin_role, "Role" owner_role
WHERE m."roleId" = admin_role.id
  AND admin_role.code = 'BUSINESS_ADMIN'
  AND owner_role.code = 'OWNER'
  AND owner_role."businessId" IS NULL;

-- 2) Convert ALL invitations referencing any BUSINESS_ADMIN role.
UPDATE "Invitation" i
SET "roleId" = owner_role.id,
    "roleBusinessId" = NULL
FROM "Role" admin_role, "Role" owner_role
WHERE i."roleId" = admin_role.id
  AND admin_role.code = 'BUSINESS_ADMIN'
  AND owner_role.code = 'OWNER'
  AND owner_role."businessId" IS NULL;

-- 3) Delete BUSINESS_ADMIN role permissions.
DELETE FROM "RolePermission" rp
USING "Role" r
WHERE rp."roleId" = r.id
  AND r.code = 'BUSINESS_ADMIN';

-- 4) Delete every BUSINESS_ADMIN role row (system and business-scoped).
DELETE FROM "Role"
WHERE code = 'BUSINESS_ADMIN';

-- Post-migration verification queries:
--
-- 1. Verify BUSINESS_ADMIN role is gone:
--    SELECT * FROM "Role" WHERE code = 'BUSINESS_ADMIN';          -- expect 0 rows
--
-- 2. Verify no memberships reference BUSINESS_ADMIN:
--    SELECT COUNT(*) FROM "Membership" m
--    JOIN "Role" r ON m."roleId" = r.id
--    WHERE r.code = 'BUSINESS_ADMIN';                             -- expect 0
--
-- 3. Check new role structure:
--    SELECT code FROM "Role" WHERE "businessId" IS NULL ORDER BY code;
--    -- expect: CASHIER, MANAGER, OWNER, PLATFORM_OWNER, SELLER
