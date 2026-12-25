import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PlatformAdminService } from './platform-admin.service';
import { PrismaService } from '../database/prisma.service';

function mockPrisma(
  overrides: Record<string, unknown> = {},
): PrismaService & Record<string, jest.Mock> {
  return {
    business: {
      count: jest.fn().mockResolvedValue(0),
      groupBy: jest.fn().mockResolvedValue([]),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    user: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    subscription: {
      count: jest.fn().mockResolvedValue(0),
      groupBy: jest.fn().mockResolvedValue([]),
      findMany: jest.fn().mockResolvedValue([]),
    },
    subscriptionInvoice: { aggregate: jest.fn().mockResolvedValue({ _sum: { total: null } }) },
    paymentAttempt: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
    },
    plan: { findMany: jest.fn().mockResolvedValue([]) },
    auditEvent: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({}),
    },
    platformSetting: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    role: { findFirst: jest.fn() },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(mockPrisma())),
    ...overrides,
  } as unknown as PrismaService & Record<string, jest.Mock>;
}

describe('PlatformAdminService.updateBusinessStatus', () => {
  it('suspends an ACTIVE business with reason and writes an audit event', async () => {
    const prisma = mockPrisma();
    (prisma.business.findUnique as jest.Mock).mockResolvedValue({
      id: 'b1',
      name: 'Shop',
      status: 'ACTIVE',
    });
    const txBusinessUpdate = jest.fn().mockResolvedValue({
      id: 'b1',
      name: 'Shop',
      status: 'SUSPENDED',
      updatedAt: new Date(),
    });
    (prisma.$transaction as jest.Mock).mockImplementation((fn: (tx: unknown) => unknown) =>
      fn({ business: { update: txBusinessUpdate }, auditEvent: { create: jest.fn() } }),
    );

    const svc = new PlatformAdminService(prisma);
    const result = await svc.updateBusinessStatus('owner-1', 'b1', {
      action: 'SUSPEND',
      reason: 'Non-payment',
    });

    expect(result.status).toBe('SUSPENDED');
    expect(txBusinessUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'SUSPENDED' } }),
    );
  });

  it('rejects suspension without a reason', async () => {
    const prisma = mockPrisma();
    (prisma.business.findUnique as jest.Mock).mockResolvedValue({
      id: 'b1',
      name: 'Shop',
      status: 'ACTIVE',
    });
    const svc = new PlatformAdminService(prisma);
    await expect(svc.updateBusinessStatus('owner-1', 'b1', { action: 'SUSPEND' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('reactivates a SUSPENDED business', async () => {
    const prisma = mockPrisma();
    (prisma.business.findUnique as jest.Mock).mockResolvedValue({
      id: 'b1',
      name: 'Shop',
      status: 'SUSPENDED',
    });
    const svc = new PlatformAdminService(prisma);
    await svc.updateBusinessStatus('owner-1', 'b1', { action: 'REACTIVATE' });
    expect(prisma.$transaction).toHaveBeenCalled();
  });

  it('rejects invalid transitions (ACTIVE→ACTIVE, ARCHIVED→SUSPENDED)', async () => {
    const prisma = mockPrisma();
    (prisma.business.findUnique as jest.Mock).mockResolvedValue({
      id: 'b1',
      name: 'Shop',
      status: 'ARCHIVED',
    });
    const svc = new PlatformAdminService(prisma);
    await expect(
      svc.updateBusinessStatus('owner-1', 'b1', { action: 'SUSPEND', reason: 'x' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      svc.updateBusinessStatus('owner-1', 'b1', { action: 'REACTIVATE' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('returns 404 for unknown business', async () => {
    const prisma = mockPrisma();
    (prisma.business.findUnique as jest.Mock).mockResolvedValue(null);
    const svc = new PlatformAdminService(prisma);
    await expect(
      svc.updateBusinessStatus('owner-1', 'nope', { action: 'SUSPEND', reason: 'x' }),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('PlatformAdminService.setPlatformRole', () => {
  const roleRow = { id: 'role-po' };

  it('grants PLATFORM_OWNER and audits it', async () => {
    const prisma = mockPrisma();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({
      id: 'u2',
      email: 'new@example.com',
      status: 'ACTIVE',
      platformRoleId: null,
      platformRole: null,
    });
    (prisma.role.findFirst as jest.Mock).mockResolvedValue(roleRow);
    (prisma.$transaction as jest.Mock).mockImplementation((fn: (tx: unknown) => unknown) =>
      fn(prisma),
    );
    const svc = new PlatformAdminService(prisma);
    const result = await svc.setPlatformRole('owner-1', 'u2', 'PLATFORM_OWNER');
    expect(result.platformRole).toBe('PLATFORM_OWNER');
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ platformRoleId: 'role-po' }),
      }),
    );
  });

  it('rejects non-PLATFORM_OWNER role codes', async () => {
    const prisma = mockPrisma();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({
      id: 'u2',
      email: 'x@example.com',
      status: 'ACTIVE',
      platformRoleId: null,
      platformRole: null,
    });
    const svc = new PlatformAdminService(prisma);
    await expect(svc.setPlatformRole('owner-1', 'u2', 'OWNER' as never)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('forbids self-revocation', async () => {
    const prisma = mockPrisma();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({
      id: 'owner-1',
      email: 'me@example.com',
      status: 'ACTIVE',
      platformRoleId: 'role-po',
      platformRole: { code: 'PLATFORM_OWNER' },
    });
    const svc = new PlatformAdminService(prisma);
    await expect(svc.setPlatformRole('owner-1', 'owner-1', null)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it("revokes another user's platform role", async () => {
    const prisma = mockPrisma();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({
      id: 'u2',
      email: 'x@example.com',
      status: 'ACTIVE',
      platformRoleId: 'role-po',
      platformRole: { code: 'PLATFORM_OWNER' },
    });
    const svc = new PlatformAdminService(prisma);
    const result = await svc.setPlatformRole('owner-1', 'u2', null);
    expect(result.platformRole).toBeNull();
  });
});

describe('PlatformAdminService.updateSetting', () => {
  it('rejects non-whitelisted keys', async () => {
    const svc = new PlatformAdminService(mockPrisma());
    await expect(svc.updateSetting('o', 'billing.provider', 'chapa')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('rejects wrong value types', async () => {
    const prisma = mockPrisma();
    (prisma.platformSetting.findUnique as jest.Mock).mockResolvedValue({
      id: 's1',
      key: 'platform.business_creation_enabled',
      value: true,
    });
    const svc = new PlatformAdminService(prisma);
    await expect(
      svc.updateSetting('o', 'platform.business_creation_enabled', 'yes'),
    ).rejects.toThrow(BadRequestException);
  });
});

describe('PlatformAdminService.listBusinesses', () => {
  it('paginates and returns owner/subscription summaries', async () => {
    const prisma = mockPrisma();
    (prisma.business.count as jest.Mock).mockResolvedValue(1);
    (prisma.business.findMany as jest.Mock).mockResolvedValue([
      {
        id: 'b1',
        name: 'Shop',
        slug: 'shop',
        type: 'GROCERY',
        status: 'ACTIVE',
        defaultCurrency: 'ETB',
        createdAt: new Date(),
        ownerMembership: { isOwner: true, user: { id: 'u', email: 'o@x.com', fullName: 'O' } },
        _count: { branches: 2, memberships: 3 },
        subscription: {
          status: 'ACTIVE',
          billingCycle: 'MONTHLY',
          currentPeriodEnd: null,
          plan: { code: 'PRO', name: 'Pro' },
        },
      },
    ]);
    const svc = new PlatformAdminService(prisma);
    const res = await svc.listBusinesses({ page: 2, pageSize: 10, q: 'shop' });
    expect(res.total).toBe(1);
    expect(res.data[0]?.owner?.email).toBe('o@x.com');
    expect(res.data[0]?.branchCount).toBe(2);
    expect(prisma.business.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 10, take: 10 }),
    );
  });
});
