/* eslint-disable @typescript-eslint/no-explicit-any */
import { createHash } from 'node:crypto';
import { ConflictException, BadRequestException } from '@nestjs/common';
import { OnboardingService } from './onboarding.service';

describe('OnboardingService - Registration validation', () => {
  let service: OnboardingService;
  let mockPrisma: any;
  let mockPasswordService: any;
  let mockSessionService: any;
  let mockJwtService: any;
  let mockMembershipService: any;
  let mockIndustrySeed: any;
  let mockEntitlements: any;
  let mockTokenService: any;
  let mockEmailService: any;
  let tx: any;

  const baseDto = {
    name: 'Test Business',
    slug: 'test-business',
    type: 'GROCERY' as const,
    ownerEmail: 'test@example.com',
    ownerFullName: 'John Doe',
    ownerPassword: 'Secret123!',
    ownerPhone: '+251911234567',
    defaultBranchName: 'Main',
    defaultBranchCode: 'MAIN',
    planCode: 'growth',
    billingCycle: 'MONTHLY' as const,
  };

  const hashOf = (dto: unknown) =>
    createHash('sha256')
      .update(JSON.stringify(dto ?? null))
      .digest('hex');

  const storedResponse = {
    business: {
      id: 'biz-1',
      name: 'Test Business',
      slug: 'test-business',
      type: 'GROCERY',
      status: 'ACTIVE',
    },
    branch: { id: 'branch-1', name: 'Main', code: 'MAIN' },
    membership: { id: 'membership-1', userId: 'user-1', roleCode: 'OWNER', isOwner: true },
    tokens: { accessToken: 'access-token', refreshToken: 'refresh-token' },
  };

  /** Fully successful transaction mock; individual tests override pieces. */
  const buildTx = () => ({
    user: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(async ({ data }: any) => ({
        id: 'user-1',
        email: data.email,
        firstName: data.firstName,
        lastName: data.lastName,
        phone: data.phone,
        status: 'ACTIVE',
      })),
    },
    business: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(async ({ data }: any) => ({
        id: 'biz-1',
        name: data.name,
        slug: data.slug,
        type: data.type,
        status: 'ACTIVE',
      })),
      update: jest.fn().mockResolvedValue({}),
    },
    branch: {
      create: jest.fn().mockImplementation(async ({ data }: any) => ({
        id: 'branch-1',
        name: data.name,
        code: data.code,
      })),
    },
    role: {
      findFirst: jest
        .fn()
        .mockResolvedValueOnce(null) // no business-scoped OWNER role yet
        .mockResolvedValue({ id: 'system-role-1' }), // system OWNER role exists
      create: jest.fn().mockResolvedValue({ id: 'role-1' }),
    },
    rolePermission: {
      findMany: jest.fn().mockResolvedValue([{ permissionId: 'perm-1' }]),
      createMany: jest.fn().mockResolvedValue({}),
    },
    permission: {
      findMany: jest.fn().mockResolvedValue([{ id: 'perm-1' }, { id: 'perm-2' }]),
    },
    membership: {
      create: jest.fn().mockResolvedValue({ id: 'membership-1', userId: 'user-1' }),
    },
    plan: {
      findFirst: jest.fn().mockResolvedValue({ id: 'plan-1' }),
    },
    planPrice: {
      findFirst: jest.fn().mockResolvedValue({ id: 'price-1' }),
    },
    subscription: {
      create: jest.fn().mockResolvedValue({ id: 'sub-1' }),
    },
    idempotencyRecord: {
      create: jest.fn().mockResolvedValue({ id: 'idem-1' }),
    },
  });

  beforeEach(() => {
    tx = buildTx();
    mockPrisma = {
      $transaction: jest.fn(async (cb: any) => cb(tx)),
      idempotencyRecord: {
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue({}),
      },
    };

    mockPasswordService = { hash: jest.fn().mockResolvedValue('hashedPassword') };
    mockSessionService = {
      createSessionInTransaction: jest.fn().mockResolvedValue({ refreshToken: 'refresh-token' }),
    };
    mockJwtService = {
      generateAccessToken: jest.fn().mockResolvedValue('access-token'),
      getAccessTokenTtlSeconds: jest.fn().mockReturnValue(900),
    };
    mockMembershipService = {};
    mockIndustrySeed = { seedBusinessCatalog: jest.fn().mockResolvedValue(undefined) };
    mockEntitlements = {};
    mockTokenService = {
      invalidateEmailVerificationCodes: jest.fn().mockResolvedValue(undefined),
      createEmailVerificationCode: jest.fn().mockResolvedValue('123456'),
    };
    mockEmailService = { sendVerificationCodeEmail: jest.fn().mockResolvedValue(undefined) };

    service = new OnboardingService(
      mockPrisma as any,
      mockPasswordService as any,
      mockSessionService as any,
      mockJwtService as any,
      mockMembershipService as any,
      mockIndustrySeed as any,
      mockEntitlements as any,
      mockTokenService as any,
      mockEmailService as any,
    );
  });

  it('splits ownerFullName into schema firstName/lastName columns', async () => {
    await service.createBusinessWithOwner({ ...baseDto, ownerFullName: '  John   Doe ' } as any);

    const userData = tx.user.create.mock.calls[0][0].data;
    expect(userData.firstName).toBe('John');
    expect(userData.lastName).toBe('Doe');
  });

  it('keeps a single-token owner name usable (empty lastName)', async () => {
    await service.createBusinessWithOwner({ ...baseDto, ownerFullName: 'Cher' } as any);

    const userData = tx.user.create.mock.calls[0][0].data;
    expect(userData.firstName).toBe('Cher');
    expect(userData.lastName).toBe('');
  });

  it('stores the provided owner phone and checks its uniqueness', async () => {
    await service.createBusinessWithOwner({ ...baseDto } as any);

    expect(tx.user.create.mock.calls[0][0].data.phone).toBe('+251911234567');
    expect(tx.user.findUnique).toHaveBeenCalledWith({ where: { phone: '+251911234567' } });
  });

  it('omits the phone entirely when none is provided', async () => {
    const dto = { ...baseDto } as any;
    delete dto.ownerPhone;

    await service.createBusinessWithOwner(dto);

    expect(tx.user.create.mock.calls[0][0].data.phone).toBeNull();
    expect(tx.user.findUnique).toHaveBeenCalledTimes(1); // email check only
    expect(tx.user.findUnique).toHaveBeenCalledWith({ where: { email: dto.ownerEmail } });
  });

  it('throws ConflictException when email already exists', async () => {
    tx.user.findUnique = jest.fn().mockResolvedValue({ id: 'existing-user' });

    await expect(service.createBusinessWithOwner({ ...baseDto } as any)).rejects.toThrow(
      new ConflictException('Email already registered. Please use a different email or login.'),
    );
  });

  it('throws ConflictException when the provided phone already exists', async () => {
    tx.user.findUnique = jest
      .fn()
      .mockResolvedValueOnce(null) // email check
      .mockResolvedValueOnce({ id: 'existing-user' }); // phone check

    await expect(service.createBusinessWithOwner({ ...baseDto } as any)).rejects.toThrow(
      new ConflictException(
        'Phone number already registered. Please use a different phone number.',
      ),
    );
  });

  it('throws ConflictException when the business slug already exists', async () => {
    tx.business.findUnique = jest.fn().mockResolvedValue({ id: 'existing-business' });

    await expect(service.createBusinessWithOwner({ ...baseDto } as any)).rejects.toThrow(
      new ConflictException(
        'Business slug already exists. Please choose a different business name.',
      ),
    );
  });

  it('throws BadRequestException for an invalid plan', async () => {
    tx.plan.findFirst = jest.fn().mockResolvedValue(null);

    await expect(service.createBusinessWithOwner({ ...baseDto } as any)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('throws BadRequestException for an invalid billing cycle', async () => {
    tx.planPrice.findFirst = jest.fn().mockResolvedValue(null);

    await expect(service.createBusinessWithOwner({ ...baseDto } as any)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('grants all permissions to the OWNER role when the system OWNER role is missing', async () => {
    tx.role.findFirst = jest
      .fn()
      .mockResolvedValueOnce(null) // no business OWNER role
      .mockResolvedValueOnce(null); // no system OWNER role either

    await service.createBusinessWithOwner({ ...baseDto } as any);

    expect(tx.permission.findMany).toHaveBeenCalled();
    const granted = tx.rolePermission.createMany.mock.calls[0][0].data as Array<{
      roleId: string;
      permissionId: string;
    }>;
    expect(granted).toEqual([
      { roleId: 'role-1', permissionId: 'perm-1' },
      { roleId: 'role-1', permissionId: 'perm-2' },
    ]);
  });

  it('replays the stored response for a repeated idempotency key without re-running the transaction', async () => {
    const dto = { ...baseDto, idempotencyKey: 'reg-12345678' } as any;
    mockPrisma.idempotencyRecord.findFirst.mockResolvedValue({
      requestHash: hashOf(dto),
      responseStatus: 201,
      responseBody: storedResponse,
    });

    await expect(service.createBusinessWithOwner(dto)).resolves.toEqual(storedResponse);
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    expect(tx.user.create).not.toHaveBeenCalled();
  });

  it('rejects an idempotency key reused with a different request payload', async () => {
    const dto = { ...baseDto, idempotencyKey: 'reg-12345678' } as any;
    mockPrisma.idempotencyRecord.findFirst.mockResolvedValue({
      requestHash: 'a-different-hash',
      responseStatus: 201,
      responseBody: storedResponse,
    });

    await expect(service.createBusinessWithOwner(dto)).rejects.toThrow(
      new ConflictException('Idempotency key was already used with a different request'),
    );
  });

  it('rejects a retry while the original request is still in flight', async () => {
    const dto = { ...baseDto, idempotencyKey: 'reg-12345678' } as any;
    mockPrisma.idempotencyRecord.findFirst.mockResolvedValue({
      requestHash: hashOf(dto),
      responseStatus: 0,
      responseBody: {},
    });

    await expect(service.createBusinessWithOwner(dto)).rejects.toThrow(
      new ConflictException('Duplicate request: operation is already being processed'),
    );
  });

  it('derives a deterministic slug from the idempotency key and records the claim', async () => {
    const key = 'reg-12345678';
    const dto = { ...baseDto, idempotencyKey: key } as any;
    const suffix = createHash('sha256').update(key).digest('hex').slice(0, 10);

    // First lookup: replay check (nothing recorded yet). Second lookup:
    // completion step finds the record claimed inside the transaction.
    mockPrisma.idempotencyRecord.findFirst
      .mockReset()
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ id: 'idem-1', responseStatus: 0 });

    await service.createBusinessWithOwner(dto);

    const expectedSlug = `${baseDto.slug.slice(0, 80 - 11)}-${suffix}`;
    expect(tx.business.create.mock.calls[0][0].data.slug).toBe(expectedSlug);
    expect(tx.idempotencyRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        businessId: 'biz-1',
        scope: 'API',
        key,
        requestHash: hashOf(dto),
        responseStatus: 0,
      }),
    });
    expect(mockPrisma.idempotencyRecord.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ responseStatus: 201 }),
      }),
    );
  });

  it('returns the access-token TTL alongside the tokens (client contract)', async () => {
    const response = await service.createBusinessWithOwner({ ...baseDto } as any);

    expect(response.tokens).toMatchObject({
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      expiresIn: 900,
    });
  });

  it('keeps the client-supplied slug when no idempotency key is given', async () => {
    await service.createBusinessWithOwner({ ...baseDto } as any);

    expect(tx.business.create.mock.calls[0][0].data.slug).toBe('test-business');
    expect(tx.idempotencyRecord.create).not.toHaveBeenCalled();
    expect(mockPrisma.idempotencyRecord.update).not.toHaveBeenCalled();
  });
});
