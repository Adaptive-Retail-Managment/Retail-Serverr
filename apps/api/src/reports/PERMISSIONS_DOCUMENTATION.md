# Reports Module - Permission Documentation

## Permission Mapping (current)

The authoritative permission catalog is `src/platform-init/catalog.ts`
(`PERMISSION_CATALOG`), seeded by platform initialization. The legacy
`prisma/seed.ts` permission codes (`report.view`, `report.branch`,
`inventory.view`, ...) are NOT part of the catalog and must not be used —
`PermissionGuard` resolves codes from role permissions, so unknown codes
deny every request.

| Permission Code   | Resource | Scope    | Roles                          |
| ----------------- | -------- | -------- | ------------------------------ |
| `reports.view`    | reports  | BUSINESS | OWNER                          |
| `reports.branch`  | reports  | BRANCH   | MANAGER                        |

**Role Assignments:**

- **OWNER**: `reports.view` (plus `inventory.manage`, `sales.view`, ...)
- **MANAGER**: `reports.branch` (plus `inventory.physical`, `pos.access`, ...)
- **CASHIER**: `pos.access` only — NO report permissions
- **SELLER**: no digital permissions
- **PLATFORM_OWNER**: platform-level role, not a business member

## Reports Module Permission Usage

All report endpoints require ANY of `reports.view` / `reports.branch`
(`@RequireAnyPermissions`), mirroring the client nav gate
(`apps/web features/shell/nav.ts`).

| Endpoint                                             | Permission                    | Guards                          |
| ---------------------------------------------------- | ----------------------------- | ------------------------------- |
| `GET .../reports/health`                             | reports.view / reports.branch | BusinessAccessGuard, PermissionGuard |
| `GET .../reports/meta`                               | reports.view / reports.branch | BusinessAccessGuard, PermissionGuard |
| `GET .../reports/inventory/stock-balance`            | reports.view / reports.branch | BusinessAccessGuard, PermissionGuard |
| `GET .../reports/inventory/low-stock`                | reports.view / reports.branch | BusinessAccessGuard, PermissionGuard |
| `GET .../reports/inventory/stock-movements`          | reports.view / reports.branch | BusinessAccessGuard, PermissionGuard |
| `GET .../reports/inventory/valuation`                | reports.view / reports.branch | BusinessAccessGuard, PermissionGuard |

## Security Notes

1. **Branch filtering is enforced in the service, not the guard**: report
   endpoints have no `branchId` route param, so `BranchAccessGuard` does not
   apply. `ReportsService.getAccessibleBranchIds` limits every query to the
   branches the user can actually access; a `branchId` outside that set
   yields no rows.

2. **Business isolation is always enforced**: `BusinessAccessGuard`
   validates business membership before `PermissionGuard` checks codes.

3. **Permission alone never grants branch access**: `reports.branch` only
   gates entry; row-level scoping comes from `getAccessibleBranchIds`.
