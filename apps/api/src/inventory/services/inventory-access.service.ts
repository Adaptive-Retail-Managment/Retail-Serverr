import { ForbiddenException, Injectable } from '@nestjs/common';
import { MembershipService } from '../../business/services/membership.service';
import { hasPermission } from '../../business/permission-policy';

/**
 * Inventory permission sets — ANY-of semantics (a user needs one of the
 * listed codes). Mirrors the client ROLE_PERMISSIONS model:
 *
 *  - VIEW:      inventory.manage | inventory.records | inventory.physical
 *  - PHYSICAL:  inventory.manage | inventory.physical   (stock-changing ops)
 *  - APPROVE:   inventory.manage                        (oversight/approval)
 *
 * OWNER's full_access and MANAGER's manage grants resolve to the inventory
 * capabilities they cover. CASHIER's pos grant does not include inventory.
 */
export const INVENTORY_VIEW_PERMISSIONS = [
  'inventory.manage',
  'inventory.records',
  'inventory.physical',
] as const;

export const INVENTORY_PHYSICAL_PERMISSIONS = ['inventory.manage', 'inventory.physical'] as const;

export const INVENTORY_APPROVE_PERMISSIONS = ['inventory.manage'] as const;

@Injectable()
export class InventoryAccessService {
  constructor(private readonly membershipService: MembershipService) {}

  /**
   * Resolves the caller's effective inventory permissions for a business.
   * Owners are treated as holding every inventory permission (business-wide
   * authority) regardless of role-row drift.
   */
  async permissionsFor(
    userId: string,
    businessId: string,
  ): Promise<{ permissions: string[]; isOwner: boolean; membershipId: string }> {
    const membership = await this.membershipService.validateBusinessAccess(userId, businessId);
    const permissions = await this.membershipService.getUserPermissions(userId, businessId);
    return {
      permissions: membership.isOwner
        ? [...permissions, 'inventory.manage', 'inventory.records', 'inventory.physical']
        : permissions,
      isOwner: membership.isOwner,
      membershipId: membership.membershipId,
    };
  }

  /** Throws ForbiddenException unless the user holds at least one listed code. */
  async requireAny(
    userId: string,
    businessId: string,
    allowed: readonly string[],
  ): Promise<{ permissions: string[]; isOwner: boolean; membershipId: string }> {
    const access = await this.permissionsFor(userId, businessId);
    const ok = allowed.some((code) => hasPermission(access.permissions, code));
    if (!ok) {
      throw new ForbiddenException('Insufficient inventory permissions');
    }
    return access;
  }

  requireView(userId: string, businessId: string) {
    return this.requireAny(userId, businessId, INVENTORY_VIEW_PERMISSIONS);
  }

  requirePhysical(userId: string, businessId: string) {
    return this.requireAny(userId, businessId, INVENTORY_PHYSICAL_PERMISSIONS);
  }

  requireApprove(userId: string, businessId: string) {
    return this.requireAny(userId, businessId, INVENTORY_APPROVE_PERMISSIONS);
  }

  /**
   * Branch ids the user may see for list endpoints. Mirrors
   * ReportsService.buildWhereClause semantics: explicit assignments restrict;
   * OWNER without assignments sees all active branches.
   */
  async accessibleBranchIds(userId: string, businessId: string): Promise<string[]> {
    const branches = await this.membershipService.getAccessibleBranches(userId, businessId);
    return branches.map((b) => b.id);
  }

  /** Validates the user may operate on a specific branch (assignments aware). */
  async assertBranchAccess(userId: string, businessId: string, branchId: string): Promise<void> {
    await this.membershipService.validateBranchAccess(userId, businessId, branchId);
  }
}
