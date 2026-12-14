import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ReportsService } from './reports.service';
import { MembershipService } from '../../business/services/membership.service';
import type { PrismaService } from '../../database/prisma.service';

// ---------------------------------------------------------------------------
// Helpers — minimal typed mocks
// ---------------------------------------------------------------------------

function mockPrisma(overrides: Partial<PrismaService> = {}): jest.Mocked<PrismaService> {
  return {
    business: {
      findUnique: jest.fn(),
    },
    branch: {
      findUnique: jest.fn(),
    },
    ...overrides,
  } as unknown as jest.Mocked<PrismaService>;
}

function mockMembershipService(
  overrides: Partial<MembershipService> = {},
): jest.Mocked<MembershipService> {
  return {
    validateBusinessAccess: jest.fn(),
    validateBranchAccess: jest.fn(),
    getAccessibleBranches: jest.fn(),
    getUserPermissions: jest.fn(),
    ...overrides,
  } as unknown as jest.Mocked<MembershipService>;
}

const BUSINESS_CONFIG = {
  defaultCurrency: 'ETB',
  timezone: 'Africa/Addis_Ababa',
};

const ACTIVE_BRANCH = {
  id: 'branch-1',
  businessId: 'business-1',
  name: 'Downtown Store',
  code: 'DT01',
  isActive: true,
};

// ---------------------------------------------------------------------------
// ReportsService.validateBusinessAccess
// ---------------------------------------------------------------------------

describe('ReportsService.validateBusinessAccess', () => {
  it('delegates to MembershipService', async () => {
    const prisma = mockPrisma();
    const membershipService = mockMembershipService();
    membershipService.validateBusinessAccess.mockResolvedValue({
      membershipId: 'membership-1',
      roleCode: 'OWNER',
      isOwner: true,
      status: 'ACTIVE',
    });

    const service = new ReportsService(prisma, membershipService);
    const result = await service.validateBusinessAccess('user-1', 'business-1');

    expect(result).toMatchObject({
      membershipId: 'membership-1',
      roleCode: 'OWNER',
      isOwner: true,
      status: 'ACTIVE',
    });
    expect(membershipService.validateBusinessAccess).toHaveBeenCalledWith('user-1', 'business-1');
  });

  it('throws ForbiddenException when membership service throws', async () => {
    const prisma = mockPrisma();
    const membershipService = mockMembershipService();
    membershipService.validateBusinessAccess.mockRejectedValue(new ForbiddenException('No access'));

    const service = new ReportsService(prisma, membershipService);

    await expect(service.validateBusinessAccess('user-1', 'business-1')).rejects.toThrow(
      ForbiddenException,
    );
  });
});

// ---------------------------------------------------------------------------
// ReportsService.validateBranchAccess
// ---------------------------------------------------------------------------

describe('ReportsService.validateBranchAccess', () => {
  it('returns early when branchId is null', async () => {
    const prisma = mockPrisma();
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);

    await expect(
      service.validateBranchAccess('user-1', 'business-1', null),
    ).resolves.toBeUndefined();
    expect(membershipService.validateBranchAccess).not.toHaveBeenCalled();
  });

  it('delegates to MembershipService when branchId is provided', async () => {
    const prisma = mockPrisma();
    const membershipService = mockMembershipService();
    membershipService.validateBranchAccess.mockResolvedValue(undefined);

    const service = new ReportsService(prisma, membershipService);

    await expect(
      service.validateBranchAccess('user-1', 'business-1', 'branch-1'),
    ).resolves.toBeUndefined();
    expect(membershipService.validateBranchAccess).toHaveBeenCalledWith(
      'user-1',
      'business-1',
      'branch-1',
    );
  });

  it('throws ForbiddenException when membership service throws', async () => {
    const prisma = mockPrisma();
    const membershipService = mockMembershipService();
    membershipService.validateBranchAccess.mockRejectedValue(
      new ForbiddenException('No branch access'),
    );

    const service = new ReportsService(prisma, membershipService);

    await expect(service.validateBranchAccess('user-1', 'business-1', 'branch-1')).rejects.toThrow(
      ForbiddenException,
    );
  });
});

// ---------------------------------------------------------------------------
// ReportsService.getAccessibleBranchIds
// ---------------------------------------------------------------------------

describe('ReportsService.getAccessibleBranchIds', () => {
  it('returns branch IDs from membership service', async () => {
    const prisma = mockPrisma();
    const membershipService = mockMembershipService();
    membershipService.getAccessibleBranches.mockResolvedValue([ACTIVE_BRANCH]);

    const service = new ReportsService(prisma, membershipService);
    const result = await service.getAccessibleBranchIds('user-1', 'business-1');

    expect(result).toEqual(['branch-1']);
    expect(membershipService.getAccessibleBranches).toHaveBeenCalledWith('user-1', 'business-1');
  });

  it('returns empty array when no branches accessible', async () => {
    const prisma = mockPrisma();
    const membershipService = mockMembershipService();
    membershipService.getAccessibleBranches.mockResolvedValue([]);

    const service = new ReportsService(prisma, membershipService);
    const result = await service.getAccessibleBranchIds('user-1', 'business-1');

    expect(result).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// ReportsService.validateBranchActive
// ---------------------------------------------------------------------------

describe('ReportsService.validateBranchActive', () => {
  it('returns when branch exists and is active', async () => {
    const prisma = mockPrisma();
    (prisma.branch.findUnique as jest.Mock).mockResolvedValue({ isActive: true });
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);

    await expect(service.validateBranchActive('business-1', 'branch-1')).resolves.toBeUndefined();
    expect(prisma.branch.findUnique).toHaveBeenCalledWith({
      where: { businessId_id: { businessId: 'business-1', id: 'branch-1' } },
      select: { isActive: true },
    });
  });

  it('throws NotFoundException when branch does not exist', async () => {
    const prisma = mockPrisma();
    (prisma.branch.findUnique as jest.Mock).mockResolvedValue(null);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);

    await expect(service.validateBranchActive('business-1', 'branch-1')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('throws ForbiddenException when branch is not active', async () => {
    const prisma = mockPrisma();
    (prisma.branch.findUnique as jest.Mock).mockResolvedValue({ isActive: false });
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);

    await expect(service.validateBranchActive('business-1', 'branch-1')).rejects.toThrow(
      ForbiddenException,
    );
  });
});

// ---------------------------------------------------------------------------
// ReportsService.getBusinessConfig
// ---------------------------------------------------------------------------

describe('ReportsService.getBusinessConfig', () => {
  it('returns business configuration', async () => {
    const prisma = mockPrisma();
    (prisma.business.findUnique as jest.Mock).mockResolvedValue(BUSINESS_CONFIG);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);
    const result = await service.getBusinessConfig('business-1');

    expect(result).toEqual({
      currency: 'ETB',
      timezone: 'Africa/Addis_Ababa',
    });
    expect(prisma.business.findUnique).toHaveBeenCalledWith({
      where: { id: 'business-1' },
      select: {
        defaultCurrency: true,
        timezone: true,
      },
    });
  });

  it('throws NotFoundException when business does not exist', async () => {
    const prisma = mockPrisma();
    (prisma.business.findUnique as jest.Mock).mockResolvedValue(null);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);

    await expect(service.getBusinessConfig('business-1')).rejects.toThrow(NotFoundException);
  });
});

// ---------------------------------------------------------------------------
// ReportsService.buildWhereClause
// ---------------------------------------------------------------------------

describe('ReportsService.buildWhereClause', () => {
  it('builds business-level filter when no branchId and no accessible branches', () => {
    const prisma = mockPrisma();
    const membershipService = mockMembershipService();
    const service = new ReportsService(prisma, membershipService);

    const result = service.buildWhereClause('business-1', null, []);

    expect(result).toEqual({ businessId: 'business-1' });
  });

  it('builds business-level filter with branchId when provided', () => {
    const prisma = mockPrisma();
    const membershipService = mockMembershipService();
    const service = new ReportsService(prisma, membershipService);

    const result = service.buildWhereClause('business-1', 'branch-1', []);

    expect(result).toEqual({ businessId: 'business-1', branchId: 'branch-1' });
  });

  it('builds filter with accessible branches when no branchId but user has assignments', () => {
    const prisma = mockPrisma();
    const membershipService = mockMembershipService();
    const service = new ReportsService(prisma, membershipService);

    const result = service.buildWhereClause('business-1', null, ['branch-1', 'branch-2']);

    expect(result).toEqual({
      businessId: 'business-1',
      branchId: { in: ['branch-1', 'branch-2'] },
    });
  });

  it('ignores accessible branches when branchId is explicitly provided', () => {
    const prisma = mockPrisma();
    const membershipService = mockMembershipService();
    const service = new ReportsService(prisma, membershipService);

    const result = service.buildWhereClause('business-1', 'branch-1', ['branch-2', 'branch-3']);

    expect(result).toEqual({ businessId: 'business-1', branchId: 'branch-1' });
  });
});

// ---------------------------------------------------------------------------
// ReportsService.calculatePaginationMeta
// ---------------------------------------------------------------------------

describe('ReportsService.calculatePaginationMeta', () => {
  it('calculates pagination metadata correctly', () => {
    const prisma = mockPrisma();
    const membershipService = mockMembershipService();
    const service = new ReportsService(prisma, membershipService);

    const result = service.calculatePaginationMeta(2, 20, 150);

    expect(result).toEqual({
      page: 2,
      limit: 20,
      total: 150,
      totalPages: 8,
      hasNext: true,
      hasPrevious: true,
    });
  });

  it('returns hasNext false on last page', () => {
    const prisma = mockPrisma();
    const membershipService = mockMembershipService();
    const service = new ReportsService(prisma, membershipService);

    const result = service.calculatePaginationMeta(8, 20, 150);

    expect(result.hasNext).toBe(false);
    expect(result.hasPrevious).toBe(true);
  });

  it('returns hasPrevious false on first page', () => {
    const prisma = mockPrisma();
    const membershipService = mockMembershipService();
    const service = new ReportsService(prisma, membershipService);

    const result = service.calculatePaginationMeta(1, 20, 150);

    expect(result.hasNext).toBe(true);
    expect(result.hasPrevious).toBe(false);
  });

  it('handles single page results', () => {
    const prisma = mockPrisma();
    const membershipService = mockMembershipService();
    const service = new ReportsService(prisma, membershipService);

    const result = service.calculatePaginationMeta(1, 20, 15);

    expect(result).toEqual({
      page: 1,
      limit: 20,
      total: 15,
      totalPages: 1,
      hasNext: false,
      hasPrevious: false,
    });
  });
});

// ---------------------------------------------------------------------------
// ReportsService.parseDate
// ---------------------------------------------------------------------------

describe('ReportsService.parseDate', () => {
  it('parses valid ISO date string', () => {
    const prisma = mockPrisma();
    const membershipService = mockMembershipService();
    const service = new ReportsService(prisma, membershipService);

    const result = service.parseDate('2024-01-15');

    expect(result).toBeInstanceOf(Date);
    expect(result.getUTCFullYear()).toBe(2024);
    expect(result.getUTCMonth()).toBe(0); // January
    expect(result.getUTCDate()).toBe(15);
    expect(result.getUTCHours()).toBe(0);
    expect(result.getUTCMinutes()).toBe(0);
    expect(result.getUTCSeconds()).toBe(0);
  });

  it('throws error for invalid date string', () => {
    const prisma = mockPrisma();
    const membershipService = mockMembershipService();
    const service = new ReportsService(prisma, membershipService);

    expect(() => service.parseDate('invalid-date')).toThrow('Invalid date: invalid-date');
  });

  it('handles ISO date-time strings', () => {
    const prisma = mockPrisma();
    const membershipService = mockMembershipService();
    const service = new ReportsService(prisma, membershipService);

    const result = service.parseDate('2024-01-15T10:30:00Z');

    expect(result.getUTCHours()).toBe(0); // Should be normalized to midnight
  });
});

// ---------------------------------------------------------------------------
// ReportsService.createReportMetadata
// ---------------------------------------------------------------------------

describe('ReportsService.createReportMetadata', () => {
  it('creates report metadata with hasData true', () => {
    const prisma = mockPrisma();
    const membershipService = mockMembershipService();
    const service = new ReportsService(prisma, membershipService);

    const result = service.createReportMetadata('ETB', 'Africa/Addis_Ababa', true);

    expect(result).toMatchObject({
      currency: 'ETB',
      timezone: 'Africa/Addis_Ababa',
      hasData: true,
    });
    expect(result.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  });

  it('creates report metadata with hasData false', () => {
    const prisma = mockPrisma();
    const membershipService = mockMembershipService();
    const service = new ReportsService(prisma, membershipService);

    const result = service.createReportMetadata('USD', 'America/New_York', false);

    expect(result).toMatchObject({
      currency: 'USD',
      timezone: 'America/New_York',
      hasData: false,
    });
  });
});
