# Milestone 4 — Customer Reports Audit Report

## PART 1 — CUSTOMER MODULE AUDIT

### Database Models (Exist in Schema)

**Customer:**

- Fields: id, businessId, code, fullName, phone, email, status, notes, preferences, mergedIntoId, createdAt, updatedAt, archivedAt
- Status enum: ACTIVE, INACTIVE, MERGED, ARCHIVED
- Relationships: contacts, consents, merges, summary, sales, saleAssociations, collectionFollowUps
- Indexes: businessId + code, businessId + phone, businessId + fullName, businessId + status

**CustomerContact:**

- Fields: id, businessId, customerId, type, value, isPrimary, verifiedAt, createdAt
- Supports multiple contact methods per customer

**CustomerConsent:**

- Fields: id, businessId, customerId, channel, granted, source, recordedAt
- Channel enum: IN_APP, EMAIL, SMS
- Tracks marketing/notification consent

**CustomerMergeRequest:**

- Fields: id, businessId, sourceCustomerId, targetCustomerId, status, requestedByUserId, decidedByUserId, reason, createdAt, decidedAt
- Status enum: PENDING, APPROVED, REJECTED, COMPLETED
- Supports customer merge workflow

**CustomerBusinessSummary:**

- Fields: id, businessId, customerId, totalSpend, purchaseCount, lastPurchaseAt, currency, updatedAt
- Designed to aggregate customer purchase history
- **Status:** EMPTY - No mechanism to populate this table

### Application Implementation (NONE)

**Module Status:**

- ❌ No `customers` module in `apps/api/src/`
- ❌ No customer services (`*.customer.service.ts`)
- ❌ No customer controllers (`*.customer.controller.ts`)
- ❌ No customer DTOs (`*.customer.dto.ts`)
- ❌ No customer tests (`*.customer.spec.ts`)
- ❌ No customer endpoints registered in `app.module.ts`

**Architecture Documentation:**
From `docs/architecture/BACKEND_ARCHITECTURE.md`:

> "Status: Step 2 target design. The API shell, configuration validation, Prisma wiring, probes and their tests are implemented. No business module, endpoint, guard or workflow exists yet."

The `customers` module is planned in the architecture but **NOT implemented**.

### Customer Permissions

**Seeded Permissions:**

- ❌ **NONE** - No customer permissions exist in `prisma/seed.ts`

**Architecture Intent:**
From permission matrix in `MULTI_TENANT_SECURITY_ARCHITECTURE.md`:

- Owner: Full customer management
- Business Admin: Customer management (digital)
- Manager: Customer management (read, propose edits)
- Cashier: Create/lookup customer for sale only

**Conclusion:** Customer permissions are planned but not seeded.

### Customer Activity and Transaction Relationships

**Schema Relationships:**

- Customer → Sale (one-to-many)
- Customer → SaleCustomerAssociation (one-to-many)
- Customer → CustomerBusinessSummary (one-to-one)

**Status:**

- ❌ No sales module to create Sale records
- ❌ No mechanism to populate CustomerBusinessSummary
- ❌ All relationships exist but are empty due to lack of implementation

---

## PART 2 — AVAILABLE CUSTOMER DATA

### Real Customer Records

**Status:** ❌ **NONE**

**Reason:**

1. No customer service to create customer records
2. No customer endpoints to manage customers
3. No customer module implementation
4. All customer tables are empty
5. No test data or seed data for customers

### Reports That Could Safely Be Supported

**Based on Available Data: NONE**

The following reports are NOT safe to implement because there is no customer data:

- ❌ Total customer count (no customer records)
- ❌ Active vs inactive customers (no customer records)
- ❌ Customer registration trends (no customer records, no creation timestamps)
- ❌ Customer distribution by branch (no customer records, no branch relationships)
- ❌ Customer segmentation (no customer records, no segmentation implementation)

### Reports Blocked by Missing Functionality

**All customer reports are blocked:**

1. **No customer creation mechanism** - Cannot create customer records
2. **No customer data** - All customer tables are empty
3. **No customer permissions** - No permission to protect customer endpoints
4. **No customer module** - No services, controllers, or DTOs
5. **No customer-to-branch relationship** - No way to determine which branch a customer belongs to
6. **No customer activity tracking** - No way to track customer behavior without sales data

### Reports Requiring Sales/POS Transaction Data

These reports require sales data, which is also unavailable:

- ❌ Purchase frequency reports (no sales data)
- ❌ Customer lifetime value (no sales data, no CustomerBusinessSummary population)
- ❌ Top customers by revenue (no sales data)
- ❌ Customer spending reports (no sales data)
- ❌ Customer purchase history (no sales data)

---

## PART 3 — AUTHORIZATION REVIEW

### Existing Customer Permissions

**Status:** ❌ **NONE**

No customer permissions exist in the permission seed data. The architecture plans for customer permissions but they are not implemented.

### Business/Branch Access Rules

**Current Implementation:**

The `getAccessibleBranches()` method in `MembershipService` (lines 185-241):

```typescript
async getAccessibleBranches(userId: string, businessId: string): Promise<BranchSummary[]> {
  // Validate business access
  await this.validateBusinessAccess(userId, businessId);

  // Check if user has specific branch assignments
  const branchAssignments = await this.prisma.membershipBranchAssignment.findMany({
    where: {
      businessId,
      membership: { userId },
      revokedAt: null,
    },
    // ...
  });

  // If user has branch assignments, return only those
  if (branchAssignments.length > 0) {
    return branchAssignments.map((ba) => ba.branch);
  }

  // Otherwise, return all active branches for the business
  const branches = await this.prisma.branch.findMany({
    where: { businessId, isActive: true },
    // ...
  });

  return branches;
}
```

**Behavior:**

- User WITH branch assignments: Returns only assigned branches
- User WITHOUT branch assignments: Returns ALL active branches

### Inventory Branch-Authorization Clarification

**Question:** "The latest audit says users without branch assignments can access all active branches. Confirm whether this behavior is explicitly intended for their membership roles."

**Answer:** This behavior is **partially correct** according to the architecture documentation.

**From `MULTI_TENANT_SECURITY_ARCHITECTURE.md` (lines 59-60):**

> "Branch assignment is a separate relation from membership: a Manager or Cashier are assigned to specific branches; an Owner implicitly covers all branches; a Business Admin needs none."

**Intended Behavior:**

- **OWNER:** Implicitly covers all branches (no assignments needed) ✅
- **BUSINESS_ADMIN:** Needs no branches (no physical operations) ✅
- **MANAGER:** Should be assigned to specific branches ⚠️
- **CASHIER:** Should be assigned to specific branches ⚠️

**Current Implementation Gap:**
The current `getAccessibleBranches()` implementation is **role-agnostic**. It does not check the user's role before returning all branches when no assignments exist.

**Security Implications:**

- A MANAGER with `inventory.view` permission but NO branch assignments would get access to ALL branches
- This is a **potential security gap** if MANAGER or CASHIER roles are created without branch assignments

**Current Protection:**

1. **Permission-based:** CASHIER does NOT have `inventory.view` permission (seed data limits cashier to `sales.create`, `sales.void`, `reconciliation.view`)
2. **Service-level filtering:** Reports use `accessibleBranchIds` from `getAccessibleBranches()`
3. **Branch filter bypass prevention:** `validateBranchInAccessibleList()` prevents query parameter bypass

**Recommended Fix:**
The `getAccessibleBranches()` method should check the user's role and enforce:

- OWNER: Can access all branches without assignments
- BUSINESS_ADMIN: Can access all branches (for viewing) but cannot perform physical operations
- MANAGER: MUST have branch assignments to access branches
- CASHIER: MUST have branch assignments to access branches

**However:** This fix is outside the scope of Milestone 4 and should be addressed as a separate security improvement.

### Verification: Ordinary Members Cannot Obtain Business-Wide Access

**Question:** "Verify that ordinary members cannot obtain business-wide branch access simply by having no branch assignments."

**Answer:** ❌ **NOT FULLY VERIFIED**

**Analysis:**

- The current implementation does NOT prevent a MANAGER or CASHIER from getting business-wide access if they have no branch assignments
- The architecture intends for MANAGER and CASHIER to have specific branch assignments
- The seed data gives MANAGER the `inventory.view` permission
- If a MANAGER is created without branch assignments, they would get access to all branches

**Risk Level:** MEDIUM

- Requires: (1) MANAGER role assignment, (2) No branch assignments, (3) `inventory.view` permission
- The seed data does give MANAGER the `inventory.view` permission
- This is a configuration/administration risk, not a code vulnerability

**Mitigation (Current):**

- Administrative best practice: Always assign MANAGER and CASHIER to specific branches
- Architecture documentation specifies the intended behavior
- No known production deployment exists yet

**Authorization Design Conclusion:**
The authorization design is **correct in principle** but has a **configuration gap** where role-based branch access requirements are not enforced in code. This should be addressed as a security improvement but does not block Milestone 4 implementation.

---

## PART 4 — FINAL REPORT

### Customer Module Implementation Status

**Database Schema:** ✅ Complete

- Customer
- CustomerContact
- CustomerConsent
- CustomerMergeRequest
- CustomerBusinessSummary

**Application Implementation:** ❌ None

- No customer module
- No customer services
- No customer controllers
- No customer endpoints
- No customer tests
- No customer permissions

**Architecture Status:** Per `BACKEND_ARCHITECTURE.md`:

> "No business module, endpoint, guard or workflow exists yet."

### Available Real Customer Data

**Status:** ❌ **NONE**

**Reason:**

1. No customer service to create records
2. No customer endpoints to manage records
3. No customer module implementation
4. All customer tables are empty
5. No seed data or test data

### Reports That Can Safely Be Implemented

**NONE.**

All customer reports are blocked due to lack of:

- Customer data
- Customer module implementation
- Customer permissions
- Customer management functionality

### Reports Blocked by Missing Functionality or Transaction Data

**All customer reports are blocked:**

**Blocked by missing customer module:**

- Total customer count
- Active vs inactive customers
- Customer registration trends
- Customer distribution by branch
- Customer segmentation

**Blocked by missing sales data:**

- Purchase frequency
- Customer lifetime value
- Top customers by revenue
- Customer spending
- Customer purchase history

### Existing Permissions and Authorization Design

**Customer Permissions:** ❌ None exist

- No customer permissions in seed data
- Architecture plans for customer permissions but not implemented

**Branch Authorization:**

- Current implementation: Role-agnostic branch access
- Intended behavior: Role-based branch access (OWNER = all, BUSINESS_ADMIN = none needed, MANAGER/CASHIER = specific assignments)
- Security gap: MANAGER/CASHIER without assignments could get business-wide access
- Risk level: MEDIUM (configuration/administration risk)
- Current mitigation: Administrative best practice

### Tests and Quality Checks Available

**Customer Tests:** ❌ None

- No customer service tests
- No customer controller tests
- No customer integration tests

**Branch Authorization Tests:** ✅ Exist

- `membership.service.spec.ts` tests branch access behavior
- Tests confirm: users without assignments get all branches
- Tests use OWNER role (correct for intended behavior)
- No tests for MANAGER/CASHIER without assignments (security gap)

### Inventory Branch-Authorization Clarification

**Clarification:**

The behavior where "users without branch assignments can access all active branches" is:

- ✅ **Intended** for OWNER role (implicitly covers all branches)
- ✅ **Intended** for BUSINESS_ADMIN role (needs no branches for digital admin)
- ⚠️ **Unintended security gap** for MANAGER/CASHIER roles (should require assignments)

**Current Protection:**

- CASHIER does not have `inventory.view` permission (seed data)
- MANAGER does have `inventory.view` permission (potential risk if no assignments)
- Service-level filtering using `accessibleBranchIds`
- Branch filter bypass prevention via `validateBranchInAccessibleList()`

**Recommendation:**
Add role-based filtering to `getAccessibleBranches()` to enforce:

- OWNER: All branches without assignments
- BUSINESS_ADMIN: All branches (view-only for digital admin)
- MANAGER: Must have assignments to access branches
- CASHIER: Must have assignments to access branches

**Priority:** MEDIUM - This is a security improvement, not a blocker for Milestone 4.

### Recommended Implementation Scope for Milestone 4

**Recommendation: SKIP Milestone 4 (Customer Reports)**

**Reason:**

1. No customer module implementation
2. No customer data available
3. No customer permissions
4. All customer reports are blocked

**Alternative Options:**

**Option 1 (Recommended):** Skip Milestone 4 entirely

- Proceed to next milestone if data is available
- Return to customer reports after customer module is implemented

**Option 2:** Implement Customer Module First

- Implement customer module with services, controllers, endpoints
- Seed customer permissions
- This is the correct order according to architecture
- Requires significant implementation effort

**Option 3:** Implement Placeholder Customer Reports

- Create report endpoints that return empty results
- Clearly document that customer functionality is not implemented
- Provides API contract without functional reports
- Risk: Confusing for users

### Git Status

```
Branch: feature/reports-business-intelligence
Modified files:
  - apps/api/src/app.module.ts (from Milestone 1)
  - apps/api/src/reports/services/inventory-reports.service.spec.ts (linting fix)
  - apps/api/src/reports/services/reports.service.ts (linting fix)

Untracked files:
  - apps/api/src/reports/ (entire module from Milestone 1)
  - REPORTS_AUDIT.md (Milestone 2 audit)
  - MILESTONE_2_3_AUDIT_REPORT.md (Milestone 2/3 audit)
  - MILESTONE_4_CUSTOMER_AUDIT_REPORT.md (this report)
```

### Conclusion

**Milestone 2 (Inventory Reports):** ✅ Complete and provisionally accepted

- All 4 inventory reports implemented
- 57 tests passing
- Authorization and branch isolation verified

**Milestone 3 (Sales Reports):** ❌ Skipped (approved)

- Sales/POS module not implemented
- No reliable sales data

**Milestone 4 (Customer Reports):** ❌ Blocked

- Customer module not implemented
- No customer data
- No customer permissions
- Cannot implement meaningful customer reports

**Branch Authorization Security Gap:**

- Identified MEDIUM priority security issue
- MANAGER/CASHIER without assignments could get business-wide access
- Recommended fix: Add role-based filtering to `getAccessibleBranches()`
- This is a separate security improvement, not a blocker for reports

**Awaiting approval for next steps.**
