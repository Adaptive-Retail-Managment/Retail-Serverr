import { randomUUID } from 'node:crypto';
import {
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { PasswordService } from '../../identity/services/password.service';
import { SessionService } from '../../identity/services/session.service';
import { JwtService } from '../../identity/services/jwt.service';
import { MembershipService } from './membership.service';
import { IndustrySeedService } from './industry-seed.service';
import { EntitlementsService } from '../../entitlements/entitlements.service';
import { TokenService } from '../../email/token.service';
import { EmailService } from '../../email/email.service';

interface CreateBusinessDto {
  name: string;
  slug: string;
  type: 'GROCERY' | 'FASHION' | 'PHARMACY' | 'COSMETICS';
  ownerEmail: string;
  ownerFirstName: string;
  ownerLastName: string;
  ownerPassword: string;
  ownerPhone: string;
  defaultBranchName: string;
  defaultBranchCode: string;
  defaultCurrency?: string;
  timezone?: string;
  planCode: string;
  billingCycle: 'MONTHLY' | 'ANNUAL';
}

interface BusinessOnboardingResult {
  business: {
    id: string;
    name: string;
    slug: string;
    type: string;
    status: string;
  };
  branch: {
    id: string;
    name: string;
    code: string;
  };
  membership: {
    id: string;
    userId: string;
    roleCode: string;
    isOwner: boolean;
  };
  tokens: {
    accessToken: string;
    refreshToken: string;
  };
}

@Injectable()
export class OnboardingService {
  private readonly logger = new Logger(OnboardingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwordService: PasswordService,
    private readonly sessionService: SessionService,
    private readonly jwtService: JwtService,
    private readonly membershipService: MembershipService,
    private readonly industrySeed: IndustrySeedService,
    private readonly entitlements: EntitlementsService,
    private readonly tokenService: TokenService,
    private readonly emailService: EmailService,
  ) {}

  /**
   * Create a new business with default branch and owner membership
   * All operations happen in a single database transaction
   */
  async createBusinessWithOwner(dto: CreateBusinessDto): Promise<BusinessOnboardingResult> {
    const passwordHash = await this.passwordService.hash(dto.ownerPassword);

    const result = await this.prisma.$transaction(async (tx) => {
      // Check if email already exists
      const existingUser = await tx.user.findUnique({
        where: { email: dto.ownerEmail },
      });

      if (existingUser) {
        throw new ConflictException(
          'Email already registered. Please use a different email or login.',
        );
      }

      // Check if phone already exists (required)
      const existingPhone = await tx.user.findUnique({
        where: { phone: dto.ownerPhone },
      });

      if (existingPhone) {
        throw new ConflictException(
          'Phone number already registered. Please use a different phone number.',
        );
      }

      // Check if business slug already exists
      const existingBusiness = await tx.business.findUnique({
        where: { slug: dto.slug },
      });

      if (existingBusiness) {
        throw new ConflictException(
          'Business slug already exists. Please choose a different business name.',
        );
      }

      // Create user
      const user = await tx.user.create({
        data: {
          email: dto.ownerEmail,
          phone: dto.ownerPhone,
          firstName: dto.ownerFirstName.trim(),
          lastName: dto.ownerLastName.trim(),
          status: 'ACTIVE',
          credential: {
            create: {
              passwordHash,
              algorithm: 'argon2id',
              pepperVersion: 1,
            },
          },
        },
      });

      // Create business
      const business = await tx.business.create({
        data: {
          // Business.id must be supplied explicitly: the composite
          // owner-membership relation (@@unique([id, ownerMembershipId]))
          // prevents Prisma Client from auto-generating @default(uuid(7)).
          id: randomUUID(),
          name: dto.name,
          slug: dto.slug,
          type: dto.type,
          status: 'ACTIVE',
          defaultCurrency: dto.defaultCurrency || 'ETB',
          timezone: dto.timezone || 'Africa/Addis_Ababa',
        },
      });

      // Create default branch
      const branch = await tx.branch.create({
        data: {
          businessId: business.id,
          name: dto.defaultBranchName,
          code: dto.defaultBranchCode,
          isActive: true,
        },
      });

      // Industry starter catalog (categories, units, attribute definitions)
      // inside the same transaction — idempotent upserts only.
      await this.industrySeed.seedBusinessCatalog(business.id, business.type, tx);

      // Get or create OWNER role for this business
      let ownerRole = await tx.role.findFirst({
        where: {
          businessId: business.id,
          code: 'OWNER',
        },
      });

      if (!ownerRole) {
        // Clone system OWNER role to business-specific role
        const systemOwnerRole = await tx.role.findFirst({
          where: {
            businessId: null,
            code: 'OWNER',
          },
        });

        ownerRole = await tx.role.create({
          data: {
            businessId: business.id,
            code: 'OWNER',
            name: 'Business Owner',
            description: 'Full authority within the business',
            isSystem: false,
          },
        });

        if (systemOwnerRole) {
          // Copy permissions from system role
          const systemPermissions = await tx.rolePermission.findMany({
            where: { roleId: systemOwnerRole.id },
          });

          // Copy permissions
          await tx.rolePermission.createMany({
            data: systemPermissions.map((rp) => ({
              roleId: ownerRole!.id,
              permissionId: rp.permissionId,
            })),
          });
        } else {
          // Fallback: Grant all available permissions to the owner role
          const allPermissions = await tx.permission.findMany();
          await tx.rolePermission.createMany({
            data: allPermissions.map((p) => ({
              roleId: ownerRole!.id,
              permissionId: p.id,
            })),
          });
        }
      }

      if (!ownerRole) {
        throw new Error('Failed to create or find OWNER role');
      }

      // Create owner membership
      const membership = await tx.membership.create({
        data: {
          businessId: business.id,
          userId: user.id,
          roleId: ownerRole.id,
          status: 'ACTIVE',
          isOwner: true,
          joinedAt: new Date(),
        },
      });

      // Link membership to business as owner
      await tx.business.update({
        where: { id: business.id },
        data: { ownerMembershipId: membership.id },
      });

      // Create session for the new user
      const session = await this.sessionService.createSessionInTransaction(tx, user.id);

      // Find the selected plan from database
      const plan = await tx.plan.findFirst({
        where: { code: dto.planCode, status: 'ACTIVE', isPublic: true },
      });
      if (!plan) {
        throw new BadRequestException(
          `Invalid or inactive plan: ${dto.planCode}. Please select a valid subscription plan.`,
        );
      }

      // Validate billing cycle against available plan prices
      const planPrice = await tx.planPrice.findFirst({
        where: { planId: plan.id, billingCycle: dto.billingCycle, isActive: true },
      });
      if (!planPrice) {
        throw new BadRequestException(
          `Invalid billing cycle ${dto.billingCycle} for plan ${dto.planCode}. Please select a valid billing cycle.`,
        );
      }

      // Create subscription with 14-day trial
      const trialDays = 14;
      const trialEnd = new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000);
      const subscription = await tx.subscription.create({
        data: {
          businessId: business.id,
          planId: plan.id,
          status: 'TRIALING',
          billingCycle: dto.billingCycle,
          trialStartedAt: new Date(),
          trialEndsAt: trialEnd,
          currentPeriodStart: new Date(),
          currentPeriodEnd: trialEnd,
        },
      });

      return {
        user,
        business,
        branch,
        membership,
        session,
        subscription,
      };
    });

    this.logger.log(`Business created: ${result.business.slug} with owner: ${result.user.email}`);

    // Registration continues on /verify-email — the owner needs a code or
    // they can never reach payment/subscription setup. Delivery failure must
    // not roll back the already-committed business; the resend endpoint can
    // issue a fresh code.
    try {
      await this.tokenService.invalidateEmailVerificationCodes(result.user.id);
      const code = await this.tokenService.createEmailVerificationCode(result.user.id);
      await this.emailService.sendVerificationCodeEmail(
        result.user.email,
        `${result.user.firstName} ${result.user.lastName}`,
        code,
      );
    } catch (error) {
      this.logger.error(
        `Failed to send verification email for ${result.user.email}`,
        error instanceof Error ? error.stack : String(error),
      );
    }

    // Generate tokens
    const accessToken = await this.jwtService.generateAccessToken(result.user.id);
    const refreshToken = result.session.refreshToken;

    return {
      business: {
        id: result.business.id,
        name: result.business.name,
        slug: result.business.slug,
        type: result.business.type,
        status: result.business.status,
      },
      branch: {
        id: result.branch.id,
        name: result.branch.name,
        code: result.branch.code,
      },
      membership: {
        id: result.membership.id,
        userId: result.user.id,
        roleCode: 'OWNER',
        isOwner: true,
      },
      tokens: {
        accessToken,
        refreshToken,
      },
    };
  }

  /**
   * Create an additional branch for an existing business.
   * Restricted to OWNER members of that business.
   */
  async createBranch(userId: string, businessId: string, name: string, code: string) {
    await this.membershipService.validateAdminAccess(userId, businessId);
    await this.entitlements.assertBranchQuota(businessId);

    const branch = await this.prisma.branch.create({
      data: {
        businessId,
        name,
        code,
        isActive: true,
      },
    });

    this.logger.log(`Branch created: ${code} for business: ${businessId}`);

    return branch;
  }

  /**
   * Update business status.
   * Restricted to OWNER members of that business.
   */
  async updateBusinessStatus(
    userId: string,
    businessId: string,
    status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED',
  ) {
    await this.membershipService.validateAdminAccess(userId, businessId);

    const business = await this.prisma.business.update({
      where: { id: businessId },
      data: { status },
    });

    this.logger.log(`Business status updated: ${businessId} to ${status}`);

    return business;
  }

  /**
   * Update branch status.
   *
   * Authorization: the branch's owning business is resolved server-side from
   * the branch record — never trusted from the client. The caller must hold
   * an OWNER membership in that business. MANAGER, CASHIER
   * and other roles are forbidden even with branch assignments, and the
   * check does not require the branch to be currently active so that
   * administrators can reactivate it.
   */
  async updateBranchStatus(userId: string, branchId: string, isActive: boolean) {
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: { id: true, businessId: true },
    });

    if (!branch) {
      throw new NotFoundException('Branch not found');
    }

    await this.membershipService.validateAdminAccess(userId, branch.businessId);

    // Reactivating a branch consumes plan capacity — block it when the
    // plan's active-branch quota is already exhausted. Deactivation is
    // always allowed and over-limit branches are never force-closed.
    if (isActive) {
      await this.entitlements.assertBranchQuota(branch.businessId, branchId);
    }

    const updated = await this.prisma.branch.update({
      where: { id: branchId },
      data: { isActive },
    });

    this.logger.log(`Branch status updated: ${branchId} to ${isActive ? 'ACTIVE' : 'INACTIVE'}`);

    return updated;
  }
}
