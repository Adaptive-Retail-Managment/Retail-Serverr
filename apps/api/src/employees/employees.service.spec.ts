import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmployeesService } from './employees.service';
import type { PrismaService } from '../database/prisma.service';
import type { MembershipService } from '../business/services/membership.service';
import type { EmailService } from '../email/email.service';

const BIZ = '11111111-1111-1111-1111-111111111111';
const EMP = '22222222-2222-2222-2222-222222222222';
const BR = '33333333-3333-3333-3333-333333333333';

function employeeRow(over: Record<string, unknown> = {}) {
  return {
    id: EMP,
    businessId: BIZ,
    userId: null,
    employeeCode: 'EMP-0001',
    fullName: 'Aster Bekele',
    phone: null,
    email: null,
    status: 'ACTIVE',
    hiredAt: null,
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
    branchAssignments: [],
    ...over,
  };
}

type MockPrisma = ReturnType<typeof buildMockPrisma>;

function buildMockPrisma() {
  return {
    employee: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    employeeBranchAssignment: {
      findMany: jest.fn(),
      updateMany: jest.fn(),
      createMany: jest.fn(),
      create: jest.fn(),
    },
    employmentStatusHistory: { create: jest.fn() },
    membership: { findMany: jest.fn() },
    membershipBranchAssignment: {
      findMany: jest.fn(),
      create: jest.fn(),
    },
    branch: { count: jest.fn(), findMany: jest.fn() },
    role: { findFirst: jest.fn() },
    invitation: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    business: { findUnique: jest.fn() },
    user: { findUnique: jest.fn() },
    $transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) => fn(mockTx())),
  } as unknown as jest.Mocked<PrismaService>;
}

function mockTx() {
  return {
    employee: { update: jest.fn().mockResolvedValue({}) },
    employeeBranchAssignment: {
      findMany: jest.fn(),
      updateMany: jest.fn(),
      createMany: jest.fn(),
    },
    employmentStatusHistory: { create: jest.fn() },
  };
}

function mockPrisma(): MockPrisma {
  return buildMockPrisma();
}

function mockMembership(): jest.Mocked<MembershipService> {
  return {
    validateBusinessAccess: jest.fn().mockResolvedValue({
      membershipId: 'mem-1',
      roleCode: 'OWNER',
      isOwner: true,
      status: 'ACTIVE',
    }),
    validateInvitationBranchAccess: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<MembershipService>;
}

function mockEmail(): jest.Mocked<EmailService> {
  return {
    sendVerificationEmail: jest.fn(),
    sendVerificationCodeEmail: jest.fn(),
    sendPasswordResetEmail: jest.fn(),
    sendWelcomeEmail: jest.fn(),
    sendInvitationEmail: jest.fn(),
    isConfigured: jest.fn().mockReturnValue(true),
  } as unknown as jest.Mocked<EmailService>;
}

function mockConfig(): jest.Mocked<ConfigService> {
  return {
    get: jest.fn((key: string) => {
      const config: Record<string, string> = {
        APP_BASE_URL: 'http://localhost:5173',
      };
      return config[key];
    }),
  } as unknown as jest.Mocked<ConfigService>;
}

describe('EmployeesService', () => {
  let prisma: ReturnType<typeof mockPrisma>;
  let membership: ReturnType<typeof mockMembership>;
  let email: ReturnType<typeof mockEmail>;
  let config: ReturnType<typeof mockConfig>;
  let service: EmployeesService;

  beforeEach(() => {
    prisma = mockPrisma();
    membership = mockMembership();
    email = mockEmail();
    config = mockConfig();
    service = new EmployeesService(prisma, membership, email, config);
  });

  it('lists employees scoped to the business with branch data', async () => {
    (prisma.employee.findMany as jest.Mock).mockResolvedValue([
      employeeRow({
        branchAssignments: [{ branch: { id: BR, name: 'Main' } }],
      }),
    ]);
    (prisma.membership.findMany as jest.Mock).mockResolvedValue([]);

    const res = await service.list(BIZ, {});
    expect(prisma.employee.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ businessId: BIZ }) }),
    );
    expect(res).toHaveLength(1);
    expect(res[0]!.branches).toEqual([{ id: BR, name: 'Main' }]);
    expect(res[0]!.roleCode).toBeUndefined();
  });

  it('attaches the membership role code for linked accounts', async () => {
    (prisma.employee.findMany as jest.Mock).mockResolvedValue([employeeRow({ userId: 'user-9' })]);
    (prisma.membership.findMany as jest.Mock).mockResolvedValue([
      { userId: 'user-9', role: { code: 'MANAGER' } },
    ]);
    const res = await service.list(BIZ, {});
    expect(res[0]!.roleCode).toBe('MANAGER');
  });

  it('creates an employee with generated code and branch assignments', async () => {
    (prisma.branch.count as jest.Mock).mockResolvedValue(1);
    (prisma.employee.count as jest.Mock).mockResolvedValue(0);
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.employee.create as jest.Mock).mockImplementation(({ data }) =>
      Promise.resolve(
        employeeRow({
          employeeCode: data.employeeCode,
          fullName: data.fullName,
          branchAssignments: (data.branchAssignments?.create ?? []).map(
            (c: { branchId: string }) => ({
              branch: { id: c.branchId, name: 'Main' },
            }),
          ),
        }),
      ),
    );

    const res = await service.create(BIZ, {
      fullName: '  New Hire  ',
      branchIds: [BR],
    });
    expect(res.employeeCode).toBe('EMP-0001');
    expect(res.fullName).toBe('New Hire');
    expect(res.branches).toEqual([{ id: BR, name: 'Main' }]);
    expect(prisma.employee.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ businessId: BIZ, employeeCode: 'EMP-0001' }),
      }),
    );
    // Regression: EmployeeBranchAssignment's composite relation key includes
    // businessId — the nested create input must NOT repeat it or Prisma
    // rejects the payload (PrismaClientValidationError → HTTP 500).
    const createArg = (prisma.employee.create as jest.Mock).mock.calls[0]![0];
    expect(createArg.data.branchAssignments.create).toEqual([{ branchId: BR }]);
  });

  it('rejects invalid branch ids and duplicate codes', async () => {
    (prisma.branch.count as jest.Mock).mockResolvedValue(0);
    await expect(service.create(BIZ, { fullName: 'X', branchIds: [BR] })).rejects.toBeInstanceOf(
      BadRequestException,
    );

    (prisma.branch.count as jest.Mock).mockResolvedValue(1);
    (prisma.employee.count as jest.Mock).mockResolvedValue(0);
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue({ id: 'other' });
    await expect(
      service.create(BIZ, { fullName: 'X', employeeCode: 'EMP-0001' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('throws NotFound for employees outside the tenant', async () => {
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue(null);
    await expect(service.get(BIZ, EMP)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.update(BIZ, EMP, { fullName: 'Y' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.setStatus(BIZ, EMP, 'SUSPENDED')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('suspends and reactivates with status history', async () => {
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue({
      id: EMP,
      status: 'ACTIVE',
    });
    (prisma.employee.update as jest.Mock).mockResolvedValue({});
    const tx = {
      employee: { update: jest.fn().mockResolvedValue({}) },
      employmentStatusHistory: { create: jest.fn().mockResolvedValue({}) },
    };
    (prisma.$transaction as jest.Mock).mockImplementation((fn: (t: unknown) => unknown) => fn(tx));
    // get() after transaction
    (prisma.employee.findFirst as jest.Mock)
      .mockResolvedValueOnce({ id: EMP, status: 'ACTIVE' })
      .mockResolvedValueOnce(
        employeeRow({
          status: 'SUSPENDED',
          branchAssignments: [{ branch: { id: BR, name: 'Main' } }],
        }),
      );

    const res = await service.setStatus(BIZ, EMP, 'SUSPENDED', 'user-1');
    expect(res.status).toBe('SUSPENDED');
    expect(tx.employmentStatusHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        employeeId: EMP,
        status: 'SUSPENDED',
        changedByUserId: 'user-1',
      }),
    });
  });

  it('blocks edits and status changes on terminated employees', async () => {
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue({
      id: EMP,
      status: 'TERMINATED',
    });
    await expect(service.update(BIZ, EMP, { fullName: 'Y' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.setStatus(BIZ, EMP, 'ACTIVE')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('creates a hashed-token invitation for a known role', async () => {
    (prisma.role.findFirst as jest.Mock).mockResolvedValue({ id: 'role-1', code: 'MANAGER' });
    (prisma.invitation.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.invitation.create as jest.Mock).mockImplementation(({ data }) =>
      Promise.resolve({
        id: 'inv-1',
        email: data.email,
        status: 'PENDING',
        expiresAt: data.expiresAt,
        role: { code: 'MANAGER', name: 'MANAGER' },
      }),
    );

    const res = await service.invite('user-1', BIZ, {
      fullName: 'Hanna',
      email: 'Hanna@Demo.Example',
      roleCode: 'MANAGER',
      branchIds: [],
    });
    expect(res.status).toBe('PENDING');
    expect(res.roleCode).toBe('MANAGER');
    const createArg = (prisma.invitation.create as jest.Mock).mock.calls[0]![0];
    expect(createArg.data.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(createArg.data.invitedByMembershipId).toBe('mem-1');
    expect(membership.validateBusinessAccess).toHaveBeenCalledWith('user-1', BIZ);
  });

  it('rejects invitations for unknown roles and duplicate pendings', async () => {
    (prisma.role.findFirst as jest.Mock).mockResolvedValue(null);
    await expect(
      service.invite('user-1', BIZ, {
        fullName: 'X',
        email: 'x@y.z',
        roleCode: 'NOPE',
        branchIds: [],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    (prisma.role.findFirst as jest.Mock).mockResolvedValue({ id: 'r', code: 'CASHIER' });
    (prisma.invitation.findFirst as jest.Mock).mockResolvedValue({ id: 'inv-old' });
    await expect(
      service.invite('user-1', BIZ, {
        fullName: 'X',
        email: 'x@y.z',
        roleCode: 'CASHIER',
        branchIds: [],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('never grants OWNER via invitation', async () => {
    await expect(
      service.invite('user-1', BIZ, {
        fullName: 'X',
        email: 'x@y.z',
        roleCode: 'OWNER',
        branchIds: [],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.invite('user-1', BIZ, {
        fullName: 'X',
        email: 'x@y.z',
        roleCode: 'owner',
        branchIds: [],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.invitation.create).not.toHaveBeenCalled();
  });

  it('invites with branch assignments that are stored', async () => {
    (prisma.branch.count as jest.Mock).mockResolvedValue(1);
    (prisma.role.findFirst as jest.Mock).mockResolvedValue({ id: 'role-1', code: 'MANAGER' });
    (prisma.invitation.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.invitation.create as jest.Mock).mockImplementation(({ data }) =>
      Promise.resolve({
        id: 'inv-1',
        email: data.email,
        status: 'PENDING',
        expiresAt: data.expiresAt,
        role: { code: 'MANAGER', name: 'MANAGER' },
      }),
    );
    (prisma.branch.findMany as jest.Mock).mockResolvedValue([{ id: BR, name: 'Main' }]);
    (prisma.business.findUnique as jest.Mock).mockResolvedValue({ name: 'Test Business' });

    await service.invite('user-1', BIZ, {
      fullName: 'Hanna',
      email: 'hanna@test.com',
      roleCode: 'MANAGER',
      branchIds: [BR],
    });

    const createArg = (prisma.invitation.create as jest.Mock).mock.calls[0]![0];
    expect(createArg.data.branchAssignments).toEqual([BR]);
    expect(email.sendInvitationEmail).toHaveBeenCalledWith(
      'hanna@test.com',
      expect.any(String),
      'Test Business',
      'MANAGER',
      expect.stringContaining('accept-invitation'),
      ['Main'],
    );
  });

  it('fails invitation creation if email delivery fails', async () => {
    (prisma.role.findFirst as jest.Mock).mockResolvedValue({ id: 'role-1', code: 'MANAGER' });
    (prisma.invitation.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.invitation.create as jest.Mock).mockResolvedValue({
      id: 'inv-1',
      email: 'test@test.com',
      status: 'PENDING',
      role: { code: 'MANAGER' },
    });
    (prisma.branch.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.business.findUnique as jest.Mock).mockResolvedValue({ name: 'Test Business' });
    (email.sendInvitationEmail as jest.Mock).mockRejectedValue(new Error('Email failed'));

    await expect(
      service.invite('user-1', BIZ, {
        fullName: 'Test',
        email: 'test@test.com',
        roleCode: 'MANAGER',
        branchIds: [],
      }),
    ).rejects.toThrow('Email failed');
  });

  it('resends an existing invitation', async () => {
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue({
      id: EMP,
      email: 'test@test.com',
      fullName: 'Test User',
    });
    (prisma.invitation.findFirst as jest.Mock).mockResolvedValue({
      id: 'inv-1',
      email: 'test@test.com',
      tokenHash: 'abc123',
      expiresAt: new Date(Date.now() + 86400000),
      status: 'PENDING',
      business: { name: 'Test Business' },
      role: { name: 'Manager' },
    });
    (prisma.invitation.update as jest.Mock).mockResolvedValue({});
    (prisma.business.findUnique as jest.Mock).mockResolvedValue({ name: 'Test Business' });
    (prisma.role.findFirst as jest.Mock).mockResolvedValue({ id: 'role-1', code: 'MANAGER' });
    (prisma.branch.findMany as jest.Mock).mockResolvedValue([]);

    await service.resendInvitation('user-1', BIZ, 'inv-1');

    expect(email.sendInvitationEmail).toHaveBeenCalled();
    expect(prisma.invitation.update).toHaveBeenCalledWith({
      where: { id: 'inv-1' },
      data: expect.objectContaining({ expiresAt: expect.any(Date) }),
    });
  });

  it('revokes a pending invitation', async () => {
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue({
      id: EMP,
      email: 'test@test.com',
    });
    (prisma.invitation.findFirst as jest.Mock).mockResolvedValue({
      id: 'inv-1',
      status: 'PENDING',
    });
    (prisma.invitation.update as jest.Mock).mockResolvedValue({});

    await service.revokeInvitation('user-1', BIZ, 'inv-1');

    expect(prisma.invitation.update).toHaveBeenCalledWith({
      where: { id: 'inv-1' },
      data: { status: 'REVOKED', revokedAt: expect.any(Date) },
    });
  });

  it('creates physical worker without email or role', async () => {
    (prisma.branch.count as jest.Mock).mockResolvedValue(1);
    (prisma.employee.count as jest.Mock).mockResolvedValue(0);
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.employee.create as jest.Mock).mockImplementation(({ data }) =>
      Promise.resolve(
        employeeRow({
          employeeCode: data.employeeCode,
          fullName: data.fullName,
          phone: data.phone,
          branchAssignments: [],
        }),
      ),
    );

    const res = await service.create(BIZ, {
      fullName: 'Physical Worker',
      phone: '+251911000001',
      branchIds: [BR],
    });

    expect(res.employeeCode).toBe('EMP-0001');
    expect(res.fullName).toBe('Physical Worker');
    expect(res.phone).toBe('+251911000001');
    expect(prisma.employee.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          businessId: BIZ,
          userId: null,
        }),
      }),
    );
  });
});
