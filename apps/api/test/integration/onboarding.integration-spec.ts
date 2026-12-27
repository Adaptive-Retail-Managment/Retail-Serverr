import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { validateEnv } from '../../src/config/env.validation';
import { DatabaseModule } from '../../src/database/prisma.module';
import { PrismaService } from '../../src/database/prisma.service';
import { OnboardingService } from '../../src/business/services/onboarding.service';
import { PasswordService } from '../../src/identity/services/password.service';
import { SessionService } from '../../src/identity/services/session.service';
import { JwtService } from '../../src/identity/services/jwt.service';
import { IdentityModule } from '../../src/identity/identity.module';

describe('Business Onboarding Integration', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let onboardingService: OnboardingService;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          envFilePath: ['.env', '../../.env'],
          validate: validateEnv,
        }),
        DatabaseModule,
        IdentityModule,
      ],
      providers: [
        OnboardingService,
      ],
    }).compile();

    prisma = moduleRef.get<PrismaService>(PrismaService);
    onboardingService = moduleRef.get<OnboardingService>(OnboardingService);
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  describe('createBusinessWithOwner', () => {
    const testBusinessSlug = `test-business-${Date.now()}`;
    const testEmail = `test-owner-${Date.now()}@example.com`;

    it('creates a Business, owner Membership, and establishes ownerMembershipId relationship', async () => {
      const result = await onboardingService.createBusinessWithOwner({
        name: 'Test Grocery Store',
        slug: testBusinessSlug,
        type: 'GROCERY',
        ownerEmail: testEmail,
        ownerFullName: 'Test Owner',
        ownerPassword: 'SecurePassword123!',
        defaultBranchName: 'Main Branch',
        defaultBranchCode: 'MAIN',
      });

      // Verify Business was created
      expect(result.business).toBeDefined();
      expect(result.business.id).toBeDefined();
      expect(result.business.name).toBe('Test Grocery Store');
      expect(result.business.slug).toBe(testBusinessSlug);
      expect(result.business.type).toBe('GROCERY');
      expect(result.business.status).toBe('ACTIVE');

      // Verify Branch was created
      expect(result.branch).toBeDefined();
      expect(result.branch.id).toBeDefined();
      expect(result.branch.name).toBe('Main Branch');
      expect(result.branch.code).toBe('MAIN');

      // Verify Membership was created
      expect(result.membership).toBeDefined();
      expect(result.membership.id).toBeDefined();
      expect(result.membership.userId).toBeDefined();
      expect(result.membership.roleCode).toBe('OWNER');
      expect(result.membership.isOwner).toBe(true);

      // Verify tokens were generated
      expect(result.tokens).toBeDefined();
      expect(result.tokens.accessToken).toBeDefined();
      expect(result.tokens.refreshToken).toBeDefined();

      // Verify the Business.ownerMembershipId relationship in the database
      const business = await prisma.business.findUnique({
        where: { id: result.business.id },
        include: { ownerMembership: true },
      });

      expect(business).toBeDefined();
      expect(business!.ownerMembershipId).toBe(result.membership.id);
      expect(business!.ownerMembership).toBeDefined();
      expect(business!.ownerMembership!.id).toBe(result.membership.id);
      expect(business!.ownerMembership!.businessId).toBe(result.business.id);
      expect(business!.ownerMembership!.isOwner).toBe(true);

      // Verify the Membership belongs to the correct Business
      const membership = await prisma.membership.findUnique({
        where: { id: result.membership.id },
      });

      expect(membership).toBeDefined();
      expect(membership!.businessId).toBe(result.business.id);
      expect(membership!.userId).toBeDefined();
      expect(membership!.isOwner).toBe(true);
    });

    it('prevents a business from referencing another businesss membership', async () => {
      // Create first business
      const firstBusinessSlug = `test-business-1-${Date.now()}`;
      const firstEmail = `test-owner-1-${Date.now()}@example.com`;

      const firstResult = await onboardingService.createBusinessWithOwner({
        name: 'First Test Business',
        slug: firstBusinessSlug,
        type: 'FASHION',
        ownerEmail: firstEmail,
        ownerFullName: 'First Owner',
        ownerPassword: 'SecurePassword123!',
        defaultBranchName: 'First Branch',
        defaultBranchCode: 'FIRST',
      });

      // Try to create a second business and reference the first business's membership
      // This should fail due to the composite foreign key constraint
      const secondBusinessSlug = `test-business-2-${Date.now()}`;
      const secondEmail = `test-owner-2-${Date.now()}@example.com`;

      const secondResult = await onboardingService.createBusinessWithOwner({
        name: 'Second Test Business',
        slug: secondBusinessSlug,
        type: 'PHARMACY',
        ownerEmail: secondEmail,
        ownerFullName: 'Second Owner',
        ownerPassword: 'SecurePassword123!',
        defaultBranchName: 'Second Branch',
        defaultBranchCode: 'SECOND',
      });

      // Verify second business has its own membership
      const secondBusiness = await prisma.business.findUnique({
        where: { id: secondResult.business.id },
      });

      expect(secondBusiness).toBeDefined();
      expect(secondBusiness!.ownerMembershipId).toBe(secondResult.membership.id);

      // Verify the membership belongs to the second business, not the first
      const secondMembership = await prisma.membership.findUnique({
        where: { id: secondResult.membership.id },
      });

      expect(secondMembership).toBeDefined();
      expect(secondMembership!.businessId).toBe(secondResult.business.id);
      expect(secondMembership!.businessId).not.toBe(firstResult.business.id);

      // Try to manually update the second business to reference the first business's membership
      // This should fail due to the composite foreign key constraint
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.business.update({
            where: { id: secondResult.business.id },
            data: { ownerMembershipId: firstResult.membership.id },
          });
        }),
      ).rejects.toThrow();
    });

    it('does not have the redundant composite unique constraint on (id, ownerMembershipId)', async () => {
      // Query the database to check for the constraint
      const constraints = await prisma.$queryRaw<Array<{ constraint_name: string }>>`
        SELECT constraint_name
        FROM information_schema.table_constraints
        WHERE table_name = 'Business'
          AND constraint_type = 'UNIQUE'
          AND constraint_name = 'Business_id_ownerMembershipId_key'
      `;

      // The redundant constraint should not exist
      expect(constraints).toHaveLength(0);
    });

    it('has the composite foreign key constraint enforcing membership belongs to same business', async () => {
      // Query the database to check for the composite foreign key
      const constraints = await prisma.$queryRaw<Array<{ constraint_name: string }>>`
        SELECT constraint_name
        FROM information_schema.table_constraints
        WHERE table_name = 'Business'
          AND constraint_type = 'FOREIGN KEY'
          AND constraint_name = 'Business_id_ownerMembershipId_fkey'
      `;

      // The composite foreign key should exist
      expect(constraints).toHaveLength(1);
      const constraint = constraints[0];
      expect(constraint?.constraint_name).toBe('Business_id_ownerMembershipId_fkey');
    });
  });
});
