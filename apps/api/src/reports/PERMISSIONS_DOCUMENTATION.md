# Reports Module - Permission Documentation

## Final Permission Mapping (Milestone 1)

The Reports module uses the existing seeded permissions from `prisma/seed.ts` as the source of truth.

## Seeded Permissions (prisma/seed.ts)

| Permission Code | Resource | Scope    | Description           |
| --------------- | -------- | -------- | --------------------- |
| `report.view`   | report   | BUSINESS | View business reports |
| `report.branch` | report   | BRANCH   | View branch reports   |

**Role Assignments:**

- **OWNER**: All permissions (including `report.view`, `report.branch`)
- **BUSINESS_ADMIN**: All non-physical permissions (including `report.view`, `report.branch`)
- **MANAGER**: All permissions except `purchase.approve` (including `report.view`, `report.branch`)
- **CASHIER**: POS-only access (NO report permissions)

## Reports Module Permission Usage

The Reports module maps its authorization requirements to the seeded permissions as follows:

| Report Type                                                        | Permission Used | Scope    | Guard Required                                          |
| ------------------------------------------------------------------ | --------------- | -------- | ------------------------------------------------------- |
| Business-level reports (health, metadata)                          | `report.view`   | BUSINESS | BusinessAccessGuard, PermissionGuard                    |
| Branch-scoped reports (future inventory reports)                   | `report.branch` | BRANCH   | BusinessAccessGuard, BranchAccessGuard, PermissionGuard |
| Business-wide aggregated reports (future product/category reports) | `report.view`   | BUSINESS | BusinessAccessGuard, PermissionGuard                    |

## Current Implementation (Milestone 1)

| Endpoint                                     | Permission    | Guards                                                  |
| -------------------------------------------- | ------------- | ------------------------------------------------------- |
| `GET /businesses/:businessId/reports/health` | `report.view` | BusinessAccessGuard, BranchAccessGuard, PermissionGuard |
| `GET /businesses/:businessId/reports/meta`   | `report.view` | BusinessAccessGuard, BranchAccessGuard, PermissionGuard |

## Important Security Notes

1. **`report.branch` does not replace BranchAccessGuard**: The `report.branch` permission indicates the user is authorized to view branch-level reports, but `BranchAccessGuard` is still required to validate that the user has access to the specific branch being queried. The permission alone does not grant access to all branches.

2. **Business isolation is always enforced**: All report endpoints use `BusinessAccessGuard` to validate that the user is a member of the business before checking permissions.

3. **Branch filtering cannot be bypassed**: When a user specifies a `branchId` query parameter, `BranchAccessGuard` validates access. When no `branchId` is specified, the service filters to the user's accessible branches only.

## Future Milestones

**Milestone 2 (Inventory Reports):**

- Branch-scoped inventory reports will use `report.branch` permission
- Will use `BranchAccessGuard` to validate branch access
- Will filter data by accessible branches when no specific branch is requested

**Milestone 3 (Product/Category Reports):**

- Business-wide product and category reports will use `report.view` permission
- Will not use `BranchAccessGuard` (business-level reports aggregate across branches)
- Will still enforce business isolation via `BusinessAccessGuard`

## References

- Seed file: `apps/api/prisma/seed.ts`
- Permission guard: `apps/api/src/business/guards/permission.guard.ts`
- Membership service: `apps/api/src/business/services/membership.service.ts`
- Reports module: `apps/api/src/reports/reports.module.ts`
- Reports controller: `apps/api/src/reports/controllers/reports.controller.ts`
