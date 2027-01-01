import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { MembershipService } from './membership.service';
import type { PrismaService } from '../../database/prisma.service';

// ---------------------------------------------------------------------------
// Helpers — minimal typed mocks
// ---------------------------------------------------------------------------

function mockPrisma(overrides: Partial<PrismaService> = {}): jest.Mocked<PrismaService> {
  return {
    membership: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    branch: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    membershipBranchAssignment: {
      findMany: jest.fn(),
    },
    subscription: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    business: {
      findUnique: jest.fn(),
    },
    ...overrides,
  } as unknown as jest.Mocked<PrismaService>;
}

const ACTIVE_MEMBERSHIP = {
  id: 'membership-1',
  businessId: 'business-1',
  userId: 'user-1',
  status: 'ACTIVE',
  isOwner: true,
  joinedAt: new Date('2024-01-15'),
  business: {
    id: 'business-1',
    name: 'Test Business',
    slug: 'test-business',
    type: 'GROCERY',
    status: 'ACTIVE',
  },
  role: {
    code: 'OWNER',
    name: 'Business Owner',
  },
};

const ACTIVE_BRANCH = {
  id: 'branch-1',
  businessId: 'business-1',
  name: 'Downtown Store',
  code: 'DT01',
  isActive: true,
};

// ---------------------------------------------------------------------------
// MembershipService.getUserBusinesses
// ---------------------------------------------------------------------------

describe('MembershipService.getUserBusinesses', () => {
  it('returns businesses for user with ACTIVE memberships', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findMany as jest.Mock).mockResolvedValue([ACTIVE_MEMBERSHIP]);

    const service = new MembershipService(prisma);
    const result = await service.getUserBusinesses('user-1');

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: 'business-1',
      name: 'Test Business',
      roleCode: 'OWNER',
      isOwner: true,
    });
  });

  it('filters out non-ACTIVE memberships', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findMany as jest.Mock).mockResolvedValue([]);

    const service = new MembershipService(prisma);
    const result = await service.getUserBusinesses('user-1');

    expect(result).toHaveLength(0);
    expect(prisma.membership.findMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', status: 'ACTIVE' },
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
      orderBy: { joinedAt: 'desc' },
    });
  });

  it('attaches the subscription plan summary for UX gating', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findMany as jest.Mock).mockResolvedValue([ACTIVE_MEMBERSHIP]);
    (prisma.subscription.findMany as jest.Mock).mockResolvedValue([
      {
        businessId: 'business-1',
        status: 'ACTIVE',
        trialEndsAt: null,
        plan: {
          code: 'growth',
          name: 'Growth',
          features: [
            { featureKey: 'purchasing', limitValue: null, isUnlimited: false },
            { featureKey: 'branches', limitValue: 3, isUnlimited: false },
            { featureKey: 'reports', limitValue: null, isUnlimited: false },
          ],
        },
      },
    ]);

    const service = new MembershipService(prisma);
    const result = await service.getUserBusinesses('user-1');

    expect(result[0]?.subscription).toMatchObject({
      planCode: 'growth',
      planName: 'Growth',
      status: 'ACTIVE',
      featureKeys: ['purchasing', 'branches', 'reports'],
      branchLimit: 3,
    });
  });

  it('returns subscription: null for businesses without a subscription', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findMany as jest.Mock).mockResolvedValue([ACTIVE_MEMBERSHIP]);

    const service = new MembershipService(prisma);
    const result = await service.getUserBusinesses('user-1');

    expect(result[0]?.subscription).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// MembershipService.validateBusinessAccess
// ---------------------------------------------------------------------------

describe('MembershipService.validateBusinessAccess', () => {
  it('returns membership data when user has ACTIVE membership', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      id: 'membership-1',
      role: { code: 'OWNER' },
      isOwner: true,
      status: 'ACTIVE',
    });

    const service = new MembershipService(prisma);
    const result = await service.validateBusinessAccess('user-1', 'business-1');

    expect(result).toMatchObject({
      membershipId: 'membership-1',
      roleCode: 'OWNER',
      isOwner: true,
      status: 'ACTIVE',
    });
  });

  it('throws ForbiddenException when user has no membership', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue(null);

    const service = new MembershipService(prisma);

    await expect(service.validateBusinessAccess('user-1', 'business-1')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('throws ForbiddenException when membership is not ACTIVE', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      id: 'membership-1',
      role: { code: 'OWNER' },
      isOwner: true,
      status: 'SUSPENDED',
    });

    const service = new MembershipService(prisma);

    await expect(service.validateBusinessAccess('user-1', 'business-1')).rejects.toThrow(
      ForbiddenException,
    );
  });
});

// ---------------------------------------------------------------------------
// MembershipService.getUserRoleInBusiness
// ---------------------------------------------------------------------------

describe('MembershipService.getUserRoleInBusiness', () => {
  it('returns role code when user has membership', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      role: { code: 'MANAGER' },
    });

    const service = new MembershipService(prisma);
    const result = await service.getUserRoleInBusiness('user-1', 'business-1');

    expect(result).toBe('MANAGER');
  });

  it('throws ForbiddenException when user has no membership', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue(null);

    const service = new MembershipService(prisma);

    await expect(service.getUserRoleInBusiness('user-1', 'business-1')).rejects.toThrow(
      ForbiddenException,
    );
  });
});

// ---------------------------------------------------------------------------
// MembershipService.getAccessibleBranches
// ---------------------------------------------------------------------------

describe('MembershipService.getAccessibleBranches', () => {
  it('returns assigned branches when user has branch assignments', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      id: 'membership-1',
      role: { code: 'OWNER' },
      isOwner: true,
      status: 'ACTIVE',
    });
    (prisma.membershipBranchAssignment.findMany as jest.Mock).mockResolvedValue([
      {
        branch: ACTIVE_BRANCH,
      },
    ]);

    const service = new MembershipService(prisma);
    const result = await service.getAccessibleBranches('user-1', 'business-1');

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: 'branch-1',
      name: 'Downtown Store',
    });
  });

  it('returns all active branches for OWNER with no assignments', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      id: 'membership-1',
      role: { code: 'OWNER' },
      isOwner: true,
      status: 'ACTIVE',
    });
    (prisma.membershipBranchAssignment.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.branch.findMany as jest.Mock).mockResolvedValue([ACTIVE_BRANCH]);

    const service = new MembershipService(prisma);
    const result = await service.getAccessibleBranches('user-1', 'business-1');

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: 'branch-1',
      name: 'Downtown Store',
    });
  });

  it('returns all active branches for OWNER with no assignments (via isOwner flag)', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      id: 'membership-1',
      role: { code: 'OWNER' },
      isOwner: true,
      status: 'ACTIVE',
    });
    (prisma.membershipBranchAssignment.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.branch.findMany as jest.Mock).mockResolvedValue([ACTIVE_BRANCH]);

    const service = new MembershipService(prisma);
    const result = await service.getAccessibleBranches('user-1', 'business-1');

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: 'branch-1',
      name: 'Downtown Store',
    });
  });

  it('returns empty array for MANAGER with no assignments', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      id: 'membership-1',
      role: { code: 'MANAGER' },
      isOwner: false,
      status: 'ACTIVE',
    });
    (prisma.membershipBranchAssignment.findMany as jest.Mock).mockResolvedValue([]);

    const service = new MembershipService(prisma);
    const result = await service.getAccessibleBranches('user-1', 'business-1');

    expect(result).toEqual([]);
    expect(prisma.branch.findMany).not.toHaveBeenCalled();
  });

  it('returns empty array for CASHIER with no assignments', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      id: 'membership-1',
      role: { code: 'CASHIER' },
      isOwner: false,
      status: 'ACTIVE',
    });
    (prisma.membershipBranchAssignment.findMany as jest.Mock).mockResolvedValue([]);

    const service = new MembershipService(prisma);
    const result = await service.getAccessibleBranches('user-1', 'business-1');

    expect(result).toEqual([]);
    expect(prisma.branch.findMany).not.toHaveBeenCalled();
  });

  it('returns assigned branches for MANAGER with assignments', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      id: 'membership-1',
      role: { code: 'MANAGER' },
      isOwner: false,
      status: 'ACTIVE',
    });
    (prisma.membershipBranchAssignment.findMany as jest.Mock).mockResolvedValue([
      {
        branch: ACTIVE_BRANCH,
      },
    ]);

    const service = new MembershipService(prisma);
    const result = await service.getAccessibleBranches('user-1', 'business-1');

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: 'branch-1',
      name: 'Downtown Store',
    });
  });

  it('returns assigned branches for CASHIER with assignments', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      id: 'membership-1',
      role: { code: 'CASHIER' },
      isOwner: false,
      status: 'ACTIVE',
    });
    (prisma.membershipBranchAssignment.findMany as jest.Mock).mockResolvedValue([
      {
        branch: ACTIVE_BRANCH,
      },
    ]);

    const service = new MembershipService(prisma);
    const result = await service.getAccessibleBranches('user-1', 'business-1');

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: 'branch-1',
      name: 'Downtown Store',
    });
  });

  it('throws ForbiddenException when user has no business access', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue(null);

    const service = new MembershipService(prisma);

    await expect(service.getAccessibleBranches('user-1', 'business-1')).rejects.toThrow(
      ForbiddenException,
    );
  });
});

// ---------------------------------------------------------------------------
// MembershipService.validateBranchAccess
// ---------------------------------------------------------------------------

describe('MembershipService.validateBranchAccess', () => {
  it('allows access when user has branch assignment', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      id: 'membership-1',
      role: { code: 'OWNER' },
      isOwner: true,
      status: 'ACTIVE',
    });
    (prisma.membershipBranchAssignment.findMany as jest.Mock).mockResolvedValue([
      { branchId: 'branch-1' },
    ]);

    const service = new MembershipService(prisma);

    await expect(
      service.validateBranchAccess('user-1', 'business-1', 'branch-1'),
    ).resolves.toBeUndefined();

    // Should not call branch.findUnique when user has assignments
    expect(prisma.branch.findUnique).not.toHaveBeenCalled();
  });

  it('allows access for OWNER with no assignments when branch exists and is active', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      id: 'membership-1',
      role: { code: 'OWNER' },
      isOwner: true,
      status: 'ACTIVE',
    });
    (prisma.membershipBranchAssignment.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.branch.findUnique as jest.Mock).mockResolvedValue(ACTIVE_BRANCH);

    const service = new MembershipService(prisma);

    await expect(
      service.validateBranchAccess('user-1', 'business-1', 'branch-1'),
    ).resolves.toBeUndefined();
  });

  it('allows access for MANAGER with no assignments to branch (throws ForbiddenException)', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      id: 'membership-1',
      role: { code: 'MANAGER' },
      isOwner: false,
      status: 'ACTIVE',
    });
    (prisma.membershipBranchAssignment.findMany as jest.Mock).mockResolvedValue([]);

    const service = new MembershipService(prisma);

    await expect(service.validateBranchAccess('user-1', 'business-1', 'branch-1')).rejects.toThrow(
      ForbiddenException,
    );
    expect(prisma.branch.findUnique).not.toHaveBeenCalled();
  });

  it('throws ForbiddenException for MANAGER with no assignments', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      id: 'membership-1',
      role: { code: 'MANAGER' },
      isOwner: false,
      status: 'ACTIVE',
    });
    (prisma.membershipBranchAssignment.findMany as jest.Mock).mockResolvedValue([]);

    const service = new MembershipService(prisma);

    await expect(service.validateBranchAccess('user-1', 'business-1', 'branch-1')).rejects.toThrow(
      ForbiddenException,
    );
    expect(prisma.branch.findUnique).not.toHaveBeenCalled();
  });

  it('throws ForbiddenException for CASHIER with no assignments', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      id: 'membership-1',
      role: { code: 'CASHIER' },
      isOwner: false,
      status: 'ACTIVE',
    });
    (prisma.membershipBranchAssignment.findMany as jest.Mock).mockResolvedValue([]);

    const service = new MembershipService(prisma);

    await expect(service.validateBranchAccess('user-1', 'business-1', 'branch-1')).rejects.toThrow(
      ForbiddenException,
    );
    expect(prisma.branch.findUnique).not.toHaveBeenCalled();
  });

  it('allows access for MANAGER with assignment to the branch', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      id: 'membership-1',
      role: { code: 'MANAGER' },
      isOwner: false,
      status: 'ACTIVE',
    });
    (prisma.membershipBranchAssignment.findMany as jest.Mock).mockResolvedValue([
      { branchId: 'branch-1' },
    ]);

    const service = new MembershipService(prisma);

    await expect(
      service.validateBranchAccess('user-1', 'business-1', 'branch-1'),
    ).resolves.toBeUndefined();
  });

  it('allows access for CASHIER with assignment to the branch', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      id: 'membership-1',
      role: { code: 'CASHIER' },
      isOwner: false,
      status: 'ACTIVE',
    });
    (prisma.membershipBranchAssignment.findMany as jest.Mock).mockResolvedValue([
      { branchId: 'branch-1' },
    ]);

    const service = new MembershipService(prisma);

    await expect(
      service.validateBranchAccess('user-1', 'business-1', 'branch-1'),
    ).resolves.toBeUndefined();
  });

  it('throws ForbiddenException when user has assignments but not to this branch', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      id: 'membership-1',
      role: { code: 'MANAGER' },
      isOwner: false,
      status: 'ACTIVE',
    });
    (prisma.membershipBranchAssignment.findMany as jest.Mock).mockResolvedValue([
      { branchId: 'branch-2' },
    ]);

    const service = new MembershipService(prisma);

    await expect(service.validateBranchAccess('user-1', 'business-1', 'branch-1')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('throws NotFoundException when branch does not exist (OWNER)', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      id: 'membership-1',
      role: { code: 'OWNER' },
      isOwner: true,
      status: 'ACTIVE',
    });
    (prisma.membershipBranchAssignment.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.branch.findUnique as jest.Mock).mockResolvedValue(null);

    const service = new MembershipService(prisma);

    await expect(service.validateBranchAccess('user-1', 'business-1', 'branch-1')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('throws ForbiddenException when branch is not active (OWNER)', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      id: 'membership-1',
      role: { code: 'OWNER' },
      isOwner: true,
      status: 'ACTIVE',
    });
    (prisma.membershipBranchAssignment.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.branch.findUnique as jest.Mock).mockResolvedValue({
      ...ACTIVE_BRANCH,
      isActive: false,
    });

    const service = new MembershipService(prisma);

    await expect(service.validateBranchAccess('user-1', 'business-1', 'branch-1')).rejects.toThrow(
      ForbiddenException,
    );
  });
});

// ---------------------------------------------------------------------------
// MembershipService.getUserPermissions
// ---------------------------------------------------------------------------

describe('MembershipService.getUserPermissions', () => {
  it('returns permission codes for user role', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      role: {
        rolePermissions: [
          { permission: { code: 'inventory.view' } },
          { permission: { code: 'inventory.edit' } },
        ],
      },
    });

    const service = new MembershipService(prisma);
    const result = await service.getUserPermissions('user-1', 'business-1');

    expect(result).toEqual(['inventory.view', 'inventory.edit']);
  });

  it('appends full_access for owner memberships with stale role clones', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      isOwner: true,
      role: {
        rolePermissions: [{ permission: { code: 'catalog.manage' } }],
      },
    });

    const service = new MembershipService(prisma);
    const result = await service.getUserPermissions('user-1', 'business-1');

    expect(result).toEqual(['catalog.manage', 'full_access']);
  });

  it('does not append full_access for non-owner memberships', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      isOwner: false,
      role: {
        rolePermissions: [{ permission: { code: 'inventory.view' } }],
      },
    });

    const service = new MembershipService(prisma);
    const result = await service.getUserPermissions('user-1', 'business-1');

    expect(result).toEqual(['inventory.view']);
  });

  it('throws ForbiddenException when user has no membership', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue(null);

    const service = new MembershipService(prisma);

    await expect(service.getUserPermissions('user-1', 'business-1')).rejects.toThrow(
      ForbiddenException,
    );
  });
});

// ---------------------------------------------------------------------------
// MembershipService.getBusinessContext
// ---------------------------------------------------------------------------

describe('MembershipService.getBusinessContext', () => {
  it('returns complete business context', async () => {
    const prisma = mockPrisma();
    let callCount = 0;
    (prisma.membership.findUnique as jest.Mock).mockImplementation(() => {
      callCount++;
      if (callCount === 1 || callCount === 2) {
        // validateBusinessAccess calls (from getBusinessContext and getAccessibleBranches)
        return Promise.resolve({
          id: 'membership-1',
          role: { code: 'OWNER' },
          isOwner: true,
          status: 'ACTIVE',
        });
      } else if (callCount === 3) {
        // get membership details call
        return Promise.resolve({
          id: 'membership-1',
          role: { code: 'OWNER', name: 'Business Owner' },
          isOwner: true,
          status: 'ACTIVE',
          joinedAt: new Date('2024-01-15'),
        });
      } else {
        // getUserPermissions call
        return Promise.resolve({
          role: {
            rolePermissions: [
              { permission: { code: 'inventory.view' } },
              { permission: { code: 'pos.access' } },
            ],
          },
        });
      }
    });
    (prisma.business.findUnique as jest.Mock).mockResolvedValue({
      id: 'business-1',
      name: 'Test Business',
      slug: 'test-business',
      type: 'GROCERY',
      status: 'ACTIVE',
      defaultCurrency: 'ETB',
      timezone: 'Africa/Addis_Ababa',
    });
    (prisma.membershipBranchAssignment.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.branch.findMany as jest.Mock).mockResolvedValue([ACTIVE_BRANCH]);

    const service = new MembershipService(prisma);
    const result = await service.getBusinessContext('user-1', 'business-1');

    expect(result).toMatchObject({
      business: {
        id: 'business-1',
        name: 'Test Business',
      },
      membership: {
        roleCode: 'OWNER',
        isOwner: true,
      },
      branches: [
        {
          id: 'branch-1',
          name: 'Downtown Store',
        },
      ],
      permissions: ['inventory.view', 'pos.access'],
    });
  });

  it('throws ForbiddenException when user has no membership', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue(null);

    const service = new MembershipService(prisma);

    await expect(service.getBusinessContext('user-1', 'business-1')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('throws NotFoundException when business does not exist', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      id: 'membership-1',
      role: { code: 'OWNER' },
      isOwner: true,
      status: 'ACTIVE',
    });
    (prisma.business.findUnique as jest.Mock).mockResolvedValue(null);

    const service = new MembershipService(prisma);

    await expect(service.getBusinessContext('user-1', 'business-1')).rejects.toThrow(
      NotFoundException,
    );
  });
});

// ---------------------------------------------------------------------------
// MembershipService.validateAdminAccess
// ---------------------------------------------------------------------------

describe('MembershipService.validateAdminAccess', () => {
  function membershipWithRole(roleCode: string, status = 'ACTIVE') {
    return {
      id: 'membership-1',
      role: { code: roleCode },
      isOwner: roleCode === 'OWNER',
      status,
    };
  }

  it.each(['OWNER'])('allows %s', async (roleCode) => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue(membershipWithRole(roleCode));

    const service = new MembershipService(prisma);
    const result = await service.validateAdminAccess('user-1', 'business-1');

    expect(result.roleCode).toBe(roleCode);
  });

  it.each(['MANAGER', 'CASHIER', 'STAFF'])(
    'rejects non-admin role %s even with branch assignments',
    async (roleCode) => {
      const prisma = mockPrisma();
      (prisma.membership.findUnique as jest.Mock).mockResolvedValue(membershipWithRole(roleCode));
      // Branch assignments must NOT grant admin access — the method must not
      // even consult them.
      (prisma.membershipBranchAssignment.findMany as jest.Mock).mockResolvedValue([
        { branchId: 'branch-1' },
      ]);

      const service = new MembershipService(prisma);

      await expect(service.validateAdminAccess('user-1', 'business-1')).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.membershipBranchAssignment.findMany).not.toHaveBeenCalled();
    },
  );

  it('rejects when user has no membership', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue(null);

    const service = new MembershipService(prisma);

    await expect(service.validateAdminAccess('user-1', 'business-1')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('rejects suspended membership even for OWNER role', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue(
      membershipWithRole('OWNER', 'SUSPENDED'),
    );

    const service = new MembershipService(prisma);

    await expect(service.validateAdminAccess('user-1', 'business-1')).rejects.toThrow(
      ForbiddenException,
    );
  });
});
