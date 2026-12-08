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

    return memberships.map((m) => ({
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
    }));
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
   * If the user has branch assignments, only return those branches
   * Otherwise, return all active branches for the business
   */
  async getAccessibleBranches(userId: string, businessId: string): Promise<BranchSummary[]> {
    // First validate business access
    await this.validateBusinessAccess(userId, businessId);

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

    // If user has branch assignments, return only those
    if (branchAssignments.length > 0) {
      return branchAssignments.map((ba) => ({
        id: ba.branch.id,
        businessId: ba.branch.businessId,
        name: ba.branch.name,
        code: ba.branch.code,
        isActive: ba.branch.isActive,
      }));
    }

    // Otherwise, return all active branches for the business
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

  /**
   * Validate that a user has access to a specific branch
   */
  async validateBranchAccess(userId: string, businessId: string, branchId: string): Promise<void> {
    // First validate business access
    await this.validateBusinessAccess(userId, businessId);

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

    // Otherwise, check if branch exists and belongs to the business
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

    return membership.role.rolePermissions.map((rp) => rp.permission.code);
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
}
