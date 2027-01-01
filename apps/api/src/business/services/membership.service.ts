import { Injectable, NotFoundException, ForbiddenException, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';

interface BusinessSummary {
  id: string;
  name: string;
  slug: string;
  type: string;
  status: string;
  membershipId: string;
  roleCode: string;
  roleName: string;
  isOwner: boolean;
  joinedAt: Date | null;
  /**
   * Plan entitlement summary for UX gating — the server still enforces
   * every request. `null` = the business has no subscription row.
   */
  subscription: {
    planCode: string;
    planName: string;
    status: string;
    billingCycle: string;
    trialEndsAt: Date | null;
    currentPeriodEnd: Date | null;
    featureKeys: string[];
    branchLimit: number | null;
  } | null;
}

interface BranchSummary {
  id: string;
  businessId: string;
  name: string;
  code: string;
  isActive: boolean;
}

interface BusinessContext {
  business: {
    id: string;
    name: string;
    slug: string;
    type: string;
    status: string;
    defaultCurrency: string;
    timezone: string;
  };
  membership: {
    id: string;
    roleCode: string;
    roleName: string;
    isOwner: boolean;
    status: string;
    joinedAt: Date | null;
  };
  branches: BranchSummary[];
  permissions: string[];
}

@Injectable()
export class MembershipService {
  private readonly logger = new Logger(MembershipService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Get all businesses the user is a member of
   * Only returns ACTIVE memberships
   */
  async getUserBusinesses(userId: string): Promise<BusinessSummary[]> {
    const memberships = await this.prisma.membership.findMany({
      where: {
        userId,
        status: 'ACTIVE',
      },
      include: {
        business: {
          select: {
            id: true,
            name: true,
            slug: true,
            type: true,
            status: true,
          },
        },
        role: {
          select: {
            code: true,
            name: true,
          },
        },
      },
      orderBy: {
        joinedAt: 'desc',
      },
    });

    // Batch-load subscriptions + plan features so clients can shape
    // navigation without N extra requests. Enforcement stays server-side.
    const businessIds = memberships.map((m) => m.business.id);
    const subscriptions = businessIds.length
      ? await this.prisma.subscription.findMany({
          where: { businessId: { in: businessIds } },
          include: {
            plan: {
              include: {
                features: { select: { featureKey: true, limitValue: true, isUnlimited: true } },
              },
            },
          },
        })
      : [];
    const subByBusiness = new Map(subscriptions.map((s) => [s.businessId, s]));

    return memberships.map((m) => {
      const sub = subByBusiness.get(m.business.id);
      const branchesFeature = sub?.plan.features.find((f) => f.featureKey === 'branches');
      return {
        id: m.business.id,
        name: m.business.name,
        slug: m.business.slug,
        type: m.business.type,
        status: m.business.status,
        membershipId: m.id,
        roleCode: m.role.code,
        roleName: m.role.name,
        isOwner: m.isOwner,
        joinedAt: m.joinedAt,
        subscription: sub
          ? {
              planCode: sub.plan.code,
              planName: sub.plan.name,
              status: sub.status,
              billingCycle: sub.billingCycle,
              trialEndsAt: sub.trialEndsAt,
              currentPeriodEnd: sub.currentPeriodEnd,
              featureKeys: sub.plan.features.map((f) => f.featureKey),
              branchLimit:
                branchesFeature && !branchesFeature.isUnlimited ? branchesFeature.limitValue : null,
            }
          : null,
      };
    });
  }

  /**
   * Validate that a user has access to a business
   * Returns the membership if valid, throws otherwise
   */
  async validateBusinessAccess(
    userId: string,
    businessId: string,
  ): Promise<{
    membershipId: string;
    roleCode: string;
    isOwner: boolean;
    status: string;
  }> {
    const membership = await this.prisma.membership.findUnique({
      where: {
        businessId_userId: {
          businessId,
          userId,
        },
      },
      select: {
        id: true,
        role: {
          select: {
            code: true,
          },
        },
        isOwner: true,
        status: true,
      },
    });

    if (!membership) {
      this.logger.warn(
        `User ${userId} attempted to access business ${businessId} without membership`,
      );
      throw new ForbiddenException('You do not have access to this business');
    }

    if (membership.status !== 'ACTIVE') {
      this.logger.warn(
        `User ${userId} has ${membership.status} membership in business ${businessId}`,
      );
      throw new ForbiddenException('Your membership is not active');
    }

    return {
      membershipId: membership.id,
      roleCode: membership.role.code,
      isOwner: membership.isOwner,
      status: membership.status,
    };
  }

  /**
   * Get the user's role in a business
   */
  async getUserRoleInBusiness(userId: string, businessId: string): Promise<string> {
    const membership = await this.prisma.membership.findUnique({
      where: {
        businessId_userId: {
          businessId,
          userId,
        },
      },
      select: {
        role: {
          select: {
            code: true,
          },
        },
      },
    });

    if (!membership) {
      throw new ForbiddenException('You do not have access to this business');
    }

    return membership.role.code;
  }

  /**
   * Get all branches for a business that the user has access to
   *
   * Role-based access policy:
   * - OWNER: Can access all active branches without assignments
   * - MANAGER: Must have explicit branch assignments; no assignments means no access
   * - CASHIER: Must have explicit branch assignments; no assignments means no access
   * - Other roles: Follow least-privilege; must have assignments
   */
  async getAccessibleBranches(userId: string, businessId: string): Promise<BranchSummary[]> {
    // First validate business access and get role
    const membership = await this.validateBusinessAccess(userId, businessId);
    const roleCode = membership.roleCode;

    // Check if user has specific branch assignments
    const branchAssignments = await this.prisma.membershipBranchAssignment.findMany({
      where: {
        businessId,
        membership: {
          userId,
        },
        revokedAt: null,
      },
      include: {
        branch: {
          select: {
            id: true,
            businessId: true,
            name: true,
            code: true,
            isActive: true,
          },
        },
      },
    });

    // If user has branch assignments, return only those (regardless of role)
    if (branchAssignments.length > 0) {
      return branchAssignments.map((ba) => ({
        id: ba.branch.id,
        businessId: ba.branch.businessId,
        name: ba.branch.name,
        code: ba.branch.code,
        isActive: ba.branch.isActive,
      }));
    }

    // If no assignments, check role-based policy
    // OWNER can access all branches without assignments
    if (roleCode === 'OWNER') {
      const branches = await this.prisma.branch.findMany({
        where: {
          businessId,
          isActive: true,
        },
        select: {
          id: true,
          businessId: true,
          name: true,
          code: true,
          isActive: true,
        },
        orderBy: {
          name: 'asc',
        },
      });

      return branches;
    }

    // MANAGER, CASHIER, and other roles MUST have branch assignments
    // No assignments means no branch access
    this.logger.warn(
      `User ${userId} with role ${roleCode} has no branch assignments in business ${businessId}`,
    );
    return [];
  }

  /**
   * Validate that a user has access to a specific branch
   *
   * Role-based access policy:
   * - OWNER: Can access any active branch without assignments
   * - MANAGER: Must have explicit branch assignment to the branch
   * - CASHIER: Must have explicit branch assignment to the branch
   * - Other roles: Follow least-privilege; must have assignment
   */
  async validateBranchAccess(userId: string, businessId: string, branchId: string): Promise<void> {
    // First validate business access and get role
    const membership = await this.validateBusinessAccess(userId, businessId);
    const roleCode = membership.roleCode;

    // Check if user has specific branch assignments
    const branchAssignments = await this.prisma.membershipBranchAssignment.findMany({
      where: {
        businessId,
        membership: {
          userId,
        },
        revokedAt: null,
      },
      select: {
        branchId: true,
      },
    });

    // If user has branch assignments, check if branch is in the list
    if (branchAssignments.length > 0) {
      const hasAccess = branchAssignments.some((ba) => ba.branchId === branchId);
      if (!hasAccess) {
        throw new ForbiddenException('You do not have access to this branch');
      }
      // User has assignment to this branch - allow access
      return;
    }

    // If no assignments, check role-based policy
    // OWNER can access any branch without assignments
    if (roleCode === 'OWNER') {
      // Check if branch exists and belongs to the business
      const branch = await this.prisma.branch.findUnique({
        where: {
          businessId_id: {
            businessId,
            id: branchId,
          },
        },
      });

      if (!branch) {
        throw new NotFoundException('Branch not found');
      }

      if (!branch.isActive) {
        throw new ForbiddenException('Branch is not active');
      }

      return;
    }

    // MANAGER, CASHIER, and other roles MUST have branch assignments
    // No assignments means no branch access
    this.logger.warn(
      `User ${userId} with role ${roleCode} attempted to access branch ${branchId} without assignment in business ${businessId}`,
    );
    throw new ForbiddenException('You do not have access to this branch');
  }

  /**
   * Validate that a user holds the OWNER role with an ACTIVE membership in
   * the given business.
   *
   * Used for business/branch administration: branch creation, branch status
   * changes, and business status changes. MANAGER, CASHIER and other
   * non-owner roles are rejected even when they hold branch assignments —
   * assignments grant operational access, not administrative control.
   *
   * Returns the validated membership info for callers that need the role.
   */
  async validateAdminAccess(
    userId: string,
    businessId: string,
  ): Promise<{ membershipId: string; roleCode: string; isOwner: boolean; status: string }> {
    const membership = await this.validateBusinessAccess(userId, businessId);

    if (membership.roleCode !== 'OWNER') {
      this.logger.warn(
        `User ${userId} with role ${membership.roleCode} attempted an admin operation on business ${businessId}`,
      );
      throw new ForbiddenException('You do not have administrative access to this business');
    }

    return membership;
  }

  /**
   * Branch ids explicitly assigned to the user's membership in a business.
   * Empty array means unrestricted branch access (all active branches).
   */
  async getBranchAssignmentIds(userId: string, businessId: string): Promise<string[]> {
    const assignments = await this.prisma.membershipBranchAssignment.findMany({
      where: {
        businessId,
        membership: { userId },
        revokedAt: null,
      },
      select: { branchId: true },
    });
    return assignments.map((a) => a.branchId);
  }

  /**
   * Get the user's permissions for a business
   */
  async getUserPermissions(userId: string, businessId: string): Promise<string[]> {
    const membership = await this.prisma.membership.findUnique({
      where: {
        businessId_userId: {
          businessId,
          userId,
        },
      },
      include: {
        role: {
          include: {
            rolePermissions: {
              include: {
                permission: {
                  select: {
                    code: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!membership) {
      throw new ForbiddenException('You do not have access to this business');
    }

    const codes = membership.role.rolePermissions.map((rp) => rp.permission.code);
    // Owners always hold full_access — business-scoped role clones created
    // before the simplified permission model keep stale granular grants and
    // would otherwise fail checks for codes their clone never received.
    return membership.isOwner ? [...codes, 'full_access'] : codes;
  }

  /**
   * Get comprehensive business context for a user
   */
  async getBusinessContext(userId: string, businessId: string): Promise<BusinessContext> {
    // Validate access
    await this.validateBusinessAccess(userId, businessId);

    // Get business details
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: {
        id: true,
        name: true,
        slug: true,
        type: true,
        status: true,
        defaultCurrency: true,
        timezone: true,
      },
    });

    if (!business) {
      throw new NotFoundException('Business not found');
    }

    // Get membership details
    const membership = await this.prisma.membership.findUnique({
      where: {
        businessId_userId: {
          businessId,
          userId,
        },
      },
      select: {
        id: true,
        role: {
          select: {
            code: true,
            name: true,
          },
        },
        isOwner: true,
        status: true,
        joinedAt: true,
      },
    });

    if (!membership) {
      throw new ForbiddenException('You do not have access to this business');
    }

    // Get accessible branches
    const branches = await this.getAccessibleBranches(userId, businessId);

    // Get permissions
    const permissions = await this.getUserPermissions(userId, businessId);

    return {
      business: {
        id: business.id,
        name: business.name,
        slug: business.slug,
        type: business.type,
        status: business.status,
        defaultCurrency: business.defaultCurrency,
        timezone: business.timezone,
      },
      membership: {
        id: membership.id,
        roleCode: membership.role.code,
        roleName: membership.role.name,
        isOwner: membership.isOwner,
        status: membership.status,
        joinedAt: membership.joinedAt,
      },
      branches,
      permissions,
    };
  }

  /**
   * Validate that a user can invite employees to specific branches
   *
   * Policy:
   * - OWNER: Can invite to any branch
   * - MANAGER: Can only invite to branches they have access to
   * - CASHIER: Cannot invite employees (handled by permission guard)
   */
  async validateInvitationBranchAccess(
    userId: string,
    businessId: string,
    branchIds: string[],
  ): Promise<void> {
    const membership = await this.validateBusinessAccess(userId, businessId);
    const roleCode = membership.roleCode;

    // OWNER can invite to any branch
    if (roleCode === 'OWNER') {
      return;
    }

    // For MANAGER and other roles, check branch assignments
    const accessibleBranchIds = await this.getBranchAssignmentIds(userId, businessId);

    // If user has no branch assignments, they cannot invite to any branch
    if (accessibleBranchIds.length === 0) {
      throw new ForbiddenException('You do not have branch access to invite employees');
    }

    // Check if all requested branches are in the user's accessible branches
    const accessibleSet = new Set(accessibleBranchIds);
    for (const branchId of branchIds) {
      if (!accessibleSet.has(branchId)) {
        throw new ForbiddenException(`You do not have access to branch ${branchId}`);
      }
    }
  }
}
