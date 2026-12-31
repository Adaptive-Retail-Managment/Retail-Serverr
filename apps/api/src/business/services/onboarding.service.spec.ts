/* eslint-disable @typescript-eslint/no-explicit-any */
import { ConflictException, BadRequestException } from '@nestjs/common';
import { OnboardingService } from './onboarding.service';

describe('OnboardingService - Validation', () => {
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

  beforeEach(() => {
    mockPrisma = {
      $transaction: jest.fn(),
      user: {
        findUnique: jest.fn(),
        create: jest.fn(),
      },
      business: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      branch: {
        create: jest.fn(),
      },
      role: {
        findFirst: jest.fn(),
        create: jest.fn(),
      },
      rolePermission: {
        findMany: jest.fn(),
        createMany: jest.fn(),
      },
      membership: {
        create: jest.fn(),
      },
      plan: {
        findFirst: jest.fn(),
      },
      planPrice: {
        findFirst: jest.fn(),
      },
      subscription: {
        create: jest.fn(),
      },
    };

    mockPasswordService = {
      hash: jest.fn().mockResolvedValue('hashedPassword'),
    };

    mockSessionService = {
      createSessionInTransaction: jest.fn().mockResolvedValue({
        refreshToken: 'refreshToken',
      }),
    };

    mockJwtService = {
      generateAccessToken: jest.fn().mockResolvedValue('accessToken'),
    };

    mockMembershipService = {};

    mockIndustrySeed = {
      seedBusinessCatalog: jest.fn().mockResolvedValue(undefined),
    };

    mockEntitlements = {};

    mockTokenService = {
      invalidateEmailVerificationCodes: jest.fn().mockResolvedValue(undefined),
      createEmailVerificationCode: jest.fn().mockResolvedValue('123456'),
    };

    mockEmailService = {
      sendVerificationCodeEmail: jest.fn().mockResolvedValue(undefined),
    };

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

  const validDto = {
    name: 'Test Business',
    slug: 'test-business',
    type: 'GROCERY' as const,
    ownerEmail: 'test@example.com',
    ownerFirstName: 'John',
    ownerLastName: 'Doe',
    ownerPassword: 'Password123',
    ownerPhone: '+251911234567',
    defaultBranchName: 'Main',
    defaultBranchCode: 'MAIN',
    planCode: 'growth',
    billingCycle: 'MONTHLY' as const,
  };

  it('should throw ConflictException when email already exists', async () => {
    mockPrisma.user.findUnique.mockResolvedValueOnce({ id: 'existing-user' });
    mockPrisma.$transaction.mockImplementation(async (cb: any) => {
      const tx = {
        user: { findUnique: mockPrisma.user.findUnique },
      };
      return cb(tx);
    });

    try {
      await service.createBusinessWithOwner(validDto);
      fail('Expected ConflictException');
    } catch (error) {
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).message).toContain('Email already registered');
    }
  });

  it('should throw ConflictException when phone already exists', async () => {
    mockPrisma.user.findUnique
      .mockResolvedValueOnce(null) // email check
      .mockResolvedValueOnce({ id: 'existing-user' }); // phone check

    mockPrisma.$transaction.mockImplementation(async (cb: any) => {
      const tx = {
        user: { findUnique: mockPrisma.user.findUnique },
      };
      return cb(tx);
    });

    try {
      await service.createBusinessWithOwner(validDto);
      fail('Expected ConflictException');
    } catch (error) {
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).message).toContain('Phone number already registered');
    }
  });

  it('should throw ConflictException when business slug already exists', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(null); // email check
    mockPrisma.user.findUnique.mockResolvedValue(null); // phone check
    mockPrisma.business.findUnique.mockResolvedValue({ id: 'existing-business' });

    mockPrisma.$transaction.mockImplementation(async (cb: any) => {
      const tx = {
        user: { findUnique: mockPrisma.user.findUnique },
        business: { findUnique: mockPrisma.business.findUnique },
      };
      return cb(tx);
    });

    try {
      await service.createBusinessWithOwner(validDto);
      fail('Expected ConflictException');
    } catch (error) {
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).message).toContain('Business slug already exists');
    }
  });

  it('should throw BadRequestException for invalid plan', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(null);
    mockPrisma.business.findUnique.mockResolvedValue(null);
    mockPrisma.plan.findFirst.mockResolvedValue(null);

    mockPrisma.$transaction.mockImplementation(async (cb: any) => {
      const tx = {
        user: {
          findUnique: mockPrisma.user.findUnique,
          create: jest.fn().mockResolvedValue({ id: 'user-1' }),
        },
        business: {
          findUnique: mockPrisma.business.findUnique,
          create: jest.fn().mockResolvedValue({ id: 'biz-1' }),
          update: jest.fn(),
        },
        branch: { create: jest.fn().mockResolvedValue({ id: 'branch-1' }) },
        role: { findFirst: jest.fn().mockResolvedValue({ id: 'role-1' }) },
        rolePermission: { findMany: jest.fn().mockResolvedValue([]) },
        membership: { create: jest.fn().mockResolvedValue({ id: 'membership-1' }) },
        businessConfiguration: { create: jest.fn().mockResolvedValue({ id: 'config-1' }) },
        subscription: { create: jest.fn().mockResolvedValue({ id: 'sub-1' }) },
        plan: { findFirst: mockPrisma.plan.findFirst },
      };
      return cb(tx);
    });

    try {
      await service.createBusinessWithOwner(validDto);
      fail('Expected BadRequestException');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).message).toContain('Invalid or inactive plan');
    }
  });

  it('should throw BadRequestException for invalid billing cycle', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(null);
    mockPrisma.business.findUnique.mockResolvedValue(null);
    mockPrisma.plan.findFirst.mockResolvedValue({ id: 'plan-1' });
    mockPrisma.planPrice.findFirst.mockResolvedValue(null);

    mockPrisma.$transaction.mockImplementation(async (cb: any) => {
      const tx = {
        user: {
          findUnique: mockPrisma.user.findUnique,
          create: jest.fn().mockResolvedValue({ id: 'user-1' }),
        },
        business: {
          findUnique: mockPrisma.business.findUnique,
          create: jest.fn().mockResolvedValue({ id: 'biz-1' }),
          update: jest.fn(),
        },
        branch: { create: jest.fn().mockResolvedValue({ id: 'branch-1' }) },
        role: { findFirst: jest.fn().mockResolvedValue({ id: 'role-1' }) },
        rolePermission: { findMany: jest.fn().mockResolvedValue([]) },
        membership: { create: jest.fn().mockResolvedValue({ id: 'membership-1' }) },
        businessConfiguration: { create: jest.fn().mockResolvedValue({ id: 'config-1' }) },
        subscription: { create: jest.fn().mockResolvedValue({ id: 'sub-1' }) },
        plan: { findFirst: mockPrisma.plan.findFirst },
        planPrice: { findFirst: mockPrisma.planPrice.findFirst },
      };
      return cb(tx);
    });

    try {
      await service.createBusinessWithOwner(validDto);
      fail('Expected BadRequestException');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).message).toContain('Invalid billing cycle');
    }
  });
});
