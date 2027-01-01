import { createHash, randomUUID } from 'node:crypto';
import {
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { PasswordService } from '../../identity/services/password.service';
import { SessionService } from '../../identity/services/session.service';
import { JwtService } from '../../identity/services/jwt.service';
import { userName } from '../../common/user-name';
import { MembershipService } from './membership.service';
import { IndustrySeedService } from './industry-seed.service';
import { EntitlementsService } from '../../entitlements/entitlements.service';
import { TokenService } from '../../email/token.service';
import { EmailService } from '../../email/email.service';
import type { CreateBusinessOnboardingDto } from '../dto/create-business-onboarding.dto';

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
    expiresIn: number;
  };
}

/** Business slug column width — derived slugs must stay within it. */
const SLUG_MAX_LENGTH = 80;
/** Length of the deterministic idempotency suffix appended to a slug. */
const IDEMPOTENCY_SUFFIX_LENGTH = 10;
/** How long a completed onboarding replay stays answerable. */
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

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
   * Create a new business with default branch and owner membership.
   * All operations happen in a single database transaction.
   *
   * The owner is described by `ownerFullName` (split into the schema's
   * firstName/lastName columns) and an optional `ownerPhone`. When the client
   * supplies an `idempotencyKey`, a completed request is replayed from the
   * IdempotencyRecord table, the business slug is derived deterministically
   * from the key, and a record is claimed inside the same transaction — so
   * network retries never create a duplicate business.
   */
  async createBusinessWithOwner(
    dto: CreateBusinessOnboardingDto,
  ): Promise<BusinessOnboardingResult> {
    const requestHash = OnboardingService.hashRequest(dto);
    const slug = dto.idempotencyKey
      ? OnboardingService.deriveDeterministicSlug(dto.slug, dto.idempotencyKey)
      : dto.slug;

    const replay = await this.replayOnboarding(dto.idempotencyKey, requestHash);
    if (replay) {
      return replay;
    }

    const passwordHash = await this.passwordService.hash(dto.ownerPassword);

    let result;
    try {
      result = await this.prisma.$transaction(async (tx) => {
        // Check if email already exists
        const existingUser = await tx.user.findUnique({
          where: { email: dto.ownerEmail },
        });

        if (existingUser) {
          throw new ConflictException(
            'Email already registered. Please use a different email or login.',
          );
        }

        // Check if phone already exists (only when the owner supplied one)
        if (dto.ownerPhone) {
          const existingPhone = await tx.user.findUnique({
            where: { phone: dto.ownerPhone },
          });

          if (existingPhone) {
            throw new ConflictException(
              'Phone number already registered. Please use a different phone number.',
            );
          }
        }

        // Check if business slug already exists
        const existingBusiness = await tx.business.findUnique({
          where: { slug },
        });

        if (existingBusiness) {
          throw new ConflictException(
            'Business slug already exists. Please choose a different business name.',
          );
        }

        const { firstName, lastName } = OnboardingService.splitOwnerFullName(dto.ownerFullName);

        // Create user (phone is optional — unique when present)
        const user = await tx.user.create({
          data: {
            email: dto.ownerEmail,
            phone: dto.ownerPhone ?? null,
            firstName,
            lastName,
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
            slug,
            type: dto.type,
            status: 'ACTIVE',
            defaultCurrency: dto.defaultCurrency || 'ETB',
            timezone: dto.timezone || 'Africa/Addis_Ababa',
          },
        });

        // Claim the idempotency key inside the mutation transaction. The
        // unique (businessId, scope, key) index serializes concurrent
        // duplicates and rolls the loser's whole transaction back.
        if (dto.idempotencyKey) {
          await this.claimIdempotencyKey(tx, business.id, dto.idempotencyKey, requestHash);
        }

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

          const createdOwnerRole = await tx.role.create({
            data: {
              businessId: business.id,
              code: 'OWNER',
              name: 'Business Owner',
              description: 'Full authority within the business',
              isSystem: false,
            },
          });
          ownerRole = createdOwnerRole;

          if (systemOwnerRole) {
            // Copy permissions from system role
            const systemPermissions = await tx.rolePermission.findMany({
              where: { roleId: systemOwnerRole.id },
            });

            await tx.rolePermission.createMany({
              data: systemPermissions.map((rp) => ({
                roleId: createdOwnerRole.id,
                permissionId: rp.permissionId,
              })),
            });
          } else {
            // Graceful fallback: the platform seed may not have created the
            // system OWNER role yet. Granting every defined permission keeps
            // onboarding working and stays inside this business's scope.
            this.logger.warn(
              'System OWNER role missing — granting all permissions to the business OWNER role',
            );
            const allPermissions = await tx.permission.findMany();
            await tx.rolePermission.createMany({
              data: allPermissions.map((p) => ({
                roleId: createdOwnerRole.id,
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
    } catch (error) {
      // Concurrent duplicate: deterministic slug collided on the unique index.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(
          'A business matching this request was already created. Please retry or refresh.',
        );
      }
      throw error;
    }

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
        userName(result.user),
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

    const response: BusinessOnboardingResult = {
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
        expiresIn: this.jwtService.getAccessTokenTtlSeconds(),
      },
    };

    await this.completeIdempotencyRecord(dto.idempotencyKey, response);

    return response;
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

  // ------------------------------------------------------------------
  // Registration-validation helpers
  // ------------------------------------------------------------------

  /** Stable fingerprint of the onboarding request for idempotent replay. */
  private static hashRequest(dto: CreateBusinessOnboardingDto): string {
    return createHash('sha256')
      .update(JSON.stringify(dto ?? null))
      .digest('hex');
  }

  /**
   * Deterministic slug for a given (slug, idempotencyKey) pair: retries
   * derive the same slug, so the business unique index rejects duplicates
   * instead of letting a retry create a second business.
   */
  private static deriveDeterministicSlug(slug: string, idempotencyKey: string): string {
    const digest = createHash('sha256').update(idempotencyKey).digest('hex');
    const suffix = digest.slice(0, IDEMPOTENCY_SUFFIX_LENGTH);
    const trimmedBase = slug.slice(0, SLUG_MAX_LENGTH - suffix.length - 1);
    return `${trimmedBase}-${suffix}`;
  }

  /** Split a normalized full name into the schema's firstName/lastName columns. */
  private static splitOwnerFullName(ownerFullName: string): {
    firstName: string;
    lastName: string;
  } {
    const parts = ownerFullName.trim().replace(/\s+/g, ' ').split(' ');
    const firstName = parts[0] ?? '';
    const lastName = parts.slice(1).join(' ');
    return { firstName, lastName };
  }

  /** Returns the stored response when this exact request already completed. */
  private async replayOnboarding(
    idempotencyKey: string | undefined,
    requestHash: string,
  ): Promise<BusinessOnboardingResult | null> {
    if (!idempotencyKey) return null;
    const existing = await this.prisma.idempotencyRecord.findFirst({
      where: { scope: 'API', key: idempotencyKey },
    });
    if (!existing) return null;
    if (existing.requestHash !== requestHash) {
      throw new ConflictException('Idempotency key was already used with a different request');
    }
    if (existing.responseStatus === 0) {
      throw new ConflictException('Duplicate request: operation is already being processed');
    }
    return existing.responseBody as unknown as BusinessOnboardingResult;
  }

  /** Claims the key inside the mutation transaction. */
  private async claimIdempotencyKey(
    tx: Prisma.TransactionClient,
    businessId: string,
    key: string,
    requestHash: string,
  ): Promise<void> {
    try {
      await tx.idempotencyRecord.create({
        data: {
          businessId,
          scope: 'API',
          key,
          requestHash,
          responseStatus: 0,
          responseBody: {},
          expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS),
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Duplicate request: operation is already being processed');
      }
      throw error;
    }
  }

  /** Best-effort storage of the response so later replays return it. */
  private async completeIdempotencyRecord(
    idempotencyKey: string | undefined,
    response: BusinessOnboardingResult,
  ): Promise<void> {
    if (!idempotencyKey) return;
    try {
      const claimed = await this.prisma.idempotencyRecord.findFirst({
        where: { scope: 'API', key: idempotencyKey },
      });
      if (!claimed || claimed.responseStatus !== 0) return;
      await this.prisma.idempotencyRecord.update({
        where: { id: claimed.id },
        data: {
          responseStatus: 201,
          responseBody: response as unknown as Prisma.InputJsonValue,
        },
      });
    } catch (error) {
      // Replay falls back to the deterministic-slug conflict path.
      this.logger.warn(
        `Failed to persist onboarding idempotency response for key ${idempotencyKey}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
