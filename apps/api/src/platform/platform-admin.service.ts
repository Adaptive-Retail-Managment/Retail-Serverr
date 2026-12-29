import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  BusinessStatusActionDto,
  ListAuditLogsQueryDto,
  ListBusinessesQueryDto,
  ListPaymentsQueryDto,
  ListSubscriptionsQueryDto,
  ListUsersQueryDto,
  PaginationDto,
} from './dto/platform-admin.dto';

/** Settings keys the platform owner may edit, with their allowed value types. */
const EDITABLE_SETTINGS: Record<string, 'boolean' | 'number' | 'numberOrNull' | 'json'> = {
  'platform.business_creation_enabled': 'boolean',
  'platform.max_businesses_per_owner': 'numberOrNull',
  'platform.default_trial_days': 'number',
  'billing.multi_business_discounts': 'json',
};

interface PageParams {
  page: number;
  pageSize: number;
}

function pageParams(dto: PaginationDto): PageParams {
  return { page: dto.page ?? 1, pageSize: dto.pageSize ?? 20 };
}

function paginate({ page, pageSize }: PageParams) {
  return { skip: (page - 1) * pageSize, take: pageSize };
}

/**
 * Platform administration service. Every method assumes the caller already
 * passed PlatformOwnerGuard; queries here are intentionally platform-wide and
 * must never be reachable through business-scoped endpoints.
 */
@Injectable()
export class PlatformAdminService {
  private readonly logger = new Logger(PlatformAdminService.name);

  constructor(private readonly prisma: PrismaService) {}

  // ------------------------------------------------------------------
  // Audit helper — platform actions are recorded with businessId NULL when
  // platform-scoped, or the target businessId for business-targeted actions.
  // ------------------------------------------------------------------
  private auditData(input: {
    actorUserId: string;
    action: string;
    targetType: string;
    targetId?: string | null;
    businessId?: string | null;
    before?: Prisma.InputJsonValue | null;
    after?: Prisma.InputJsonValue | null;
    metadata?: Prisma.InputJsonValue | null;
  }) {
    return {
      businessId: input.businessId ?? null,
      actorType: 'USER' as const,
      actorUserId: input.actorUserId,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId ?? null,
      outcome: 'SUCCESS' as const,
      before: input.before ?? undefined,
      after: input.after ?? undefined,
      metadata: input.metadata ?? undefined,
    };
  }

  // ------------------------------------------------------------------
  // Overview metrics — every number is computed from real tables. Metrics
  // with no backing data are omitted rather than fabricated.
  // ------------------------------------------------------------------
  async getOverview() {
    const [
      businessesByStatus,
      totalBusinesses,
      usersTotal,
      usersActive,
      platformOwners,
      subscriptionsByStatus,
      paidInvoicesMonth,
      paidInvoicesYear,
      industries,
      registrationsByMonth,
      recentEvents,
    ] = await Promise.all([
      this.prisma.business.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.business.count(),
      this.prisma.user.count(),
      this.prisma.user.count({ where: { status: 'ACTIVE' } }),
      this.prisma.user.count({
        where: { platformRole: { is: { code: 'PLATFORM_OWNER', businessId: null } } },
      }),
      this.prisma.subscription.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.subscriptionInvoice.aggregate({
        _sum: { total: true },
        where: {
          status: 'PAID',
          currency: 'ETB',
          paidAt: { gte: startOfMonth(new Date()) },
        },
      }),
      this.prisma.subscriptionInvoice.aggregate({
        _sum: { total: true },
        where: {
          status: 'PAID',
          currency: 'ETB',
          paidAt: { gte: startOfYear(new Date()) },
        },
      }),
      this.prisma.business.groupBy({ by: ['type'], _count: { _all: true } }),
      this.registrationTrend(),
      this.prisma.auditEvent.findMany({
        where: { action: { startsWith: 'platform.' } },
        orderBy: { occurredAt: 'desc' },
        take: 10,
        select: {
          id: true,
          action: true,
          targetType: true,
          targetId: true,
          actorUserId: true,
          businessId: true,
          occurredAt: true,
          business: { select: { name: true } },
        },
      }),
    ]);

    const statusCounts = Object.fromEntries(
      businessesByStatus.map((r) => [r.status, r._count._all]),
    ) as Record<string, number>;

    const subCounts = Object.fromEntries(
      subscriptionsByStatus.map((r) => [r.status, r._count._all]),
    ) as Record<string, number>;

    // Subscriptions whose paid period ends within 30 days and are still live.
    const pendingRenewals = await this.prisma.subscription.count({
      where: {
        status: { in: ['ACTIVE', 'TRIALING'] },
        currentPeriodEnd: {
          gte: new Date(),
          lte: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        },
      },
    });

    return {
      businesses: {
        total: totalBusinesses,
        active: statusCounts.ACTIVE ?? 0,
        suspended: statusCounts.SUSPENDED ?? 0,
        archived: statusCounts.ARCHIVED ?? 0,
      },
      users: {
        total: usersTotal,
        active: usersActive,
        platformOwners,
      },
      subscriptions: {
        total: Object.values(subCounts).reduce((a, b) => a + b, 0),
        byStatus: subCounts,
        pendingRenewals,
      },
      // Revenue is only reported for verified payments (PAID invoices in ETB).
      revenue: {
        currency: 'ETB',
        month: Number(paidInvoicesMonth._sum.total ?? 0),
        year: Number(paidInvoicesYear._sum.total ?? 0),
      },
      industries: industries.map((r) => ({ type: r.type, count: r._count._all })),
      registrationsByMonth,
      recentEvents: recentEvents.map((e) => ({
        id: e.id,
        action: e.action,
        targetType: e.targetType,
        targetId: e.targetId,
        actorUserId: e.actorUserId,
        businessId: e.businessId,
        businessName: e.business?.name ?? null,
        occurredAt: e.occurredAt,
      })),
    };
  }

  /** Last 6 calendar months of business registrations (raw aggregate). */
  private async registrationTrend(): Promise<{ month: string; count: number }[]> {
    const rows = await this.prisma.$queryRaw<{ month: Date; count: bigint }[]>`
      SELECT date_trunc('month', "createdAt") AS month, COUNT(*)::bigint AS count
      FROM "Business"
      WHERE "createdAt" >= date_trunc('month', now()) - interval '5 months'
      GROUP BY 1
      ORDER BY 1 ASC
    `;
    return rows.map((r) => ({
      month: r.month.toISOString().slice(0, 7),
      count: Number(r.count),
    }));
  }

  // ------------------------------------------------------------------
  // Business administration
  // ------------------------------------------------------------------
  async listBusinesses(query: ListBusinessesQueryDto) {
    const { page, pageSize } = pageParams(query);
    const where: Prisma.BusinessWhereInput = {
      ...(query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.subscriptionStatus
        ? { subscription: { is: { status: query.subscriptionStatus } } }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.business.count({ where }),
      this.prisma.business.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...paginate({ page, pageSize }),
        select: {
          id: true,
          name: true,
          slug: true,
          type: true,
          status: true,
          defaultCurrency: true,
          createdAt: true,
          ownerMembership: {
            select: {
              isOwner: true,
              user: { select: { id: true, email: true, firstName: true, lastName: true } },
            },
          },
          _count: { select: { branches: true, memberships: true } },
          subscription: {
            select: {
              status: true,
              billingCycle: true,
              currentPeriodEnd: true,
              plan: { select: { code: true, name: true } },
            },
          },
        },
      }),
    ]);

    return {
      data: rows.map((b) => ({
        id: b.id,
        name: b.name,
        slug: b.slug,
        type: b.type,
        status: b.status,
        currency: b.defaultCurrency,
        createdAt: b.createdAt,
        owner: b.ownerMembership
          ? {
              id: b.ownerMembership.user.id,
              email: b.ownerMembership.user.email,
              fullName: `${b.ownerMembership.user.firstName} ${b.ownerMembership.user.lastName}`,
            }
          : null,
        branchCount: b._count.branches,
        memberCount: b._count.memberships,
        subscription: b.subscription
          ? {
              status: b.subscription.status,
              billingCycle: b.subscription.billingCycle,
              currentPeriodEnd: b.subscription.currentPeriodEnd,
              plan: b.subscription.plan,
            }
          : null,
      })),
      page,
      pageSize,
      total,
    };
  }

  async getBusinessDetail(businessId: string) {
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
        createdAt: true,
        updatedAt: true,
        archivedAt: true,
        ownerMembership: {
          select: {
            id: true,
            isOwner: true,
            status: true,
            user: {
              select: { id: true, email: true, firstName: true, lastName: true, status: true },
            },
          },
        },
        _count: { select: { branches: true, memberships: true } },
        branches: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            name: true,
            code: true,
            isActive: true,
            createdAt: true,
          },
        },
        subscription: {
          select: {
            id: true,
            status: true,
            billingCycle: true,
            trialStartedAt: true,
            trialEndsAt: true,
            currentPeriodStart: true,
            currentPeriodEnd: true,
            graceEndsAt: true,
            cancelAtPeriodEnd: true,
            cancelledAt: true,
            createdAt: true,
            plan: {
              select: {
                id: true,
                code: true,
                name: true,
                status: true,
                prices: { select: { billingCycle: true, currency: true, amount: true } },
              },
            },
          },
        },
        invoices: {
          orderBy: { issuedAt: 'desc' },
          take: 20,
          select: {
            id: true,
            number: true,
            status: true,
            currency: true,
            subtotal: true,
            total: true,
            periodStart: true,
            periodEnd: true,
            issuedAt: true,
            dueAt: true,
            paidAt: true,
          },
        },
        paymentAttempts: {
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: {
            id: true,
            txRef: true,
            status: true,
            provider: true,
            amount: true,
            currency: true,
            providerReference: true,
            failureReason: true,
            createdAt: true,
            verifiedAt: true,
          },
        },
        auditEvents: {
          orderBy: { occurredAt: 'desc' },
          take: 25,
          select: {
            id: true,
            action: true,
            actorType: true,
            actorUserId: true,
            outcome: true,
            before: true,
            after: true,
            occurredAt: true,
          },
        },
      },
    });

    if (!business) {
      throw new NotFoundException('Business not found');
    }
    const owner = business.ownerMembership;
    return {
      ...business,
      ownerMembership: owner
        ? {
            ...owner,
            user: {
              id: owner.user.id,
              email: owner.user.email,
              status: owner.user.status,
              fullName: `${owner.user.firstName} ${owner.user.lastName}`,
            },
          }
        : null,
    };
  }

  /**
   * Platform-level business status management.
   *
   * Allowed transitions (existing lifecycle only — no new statuses):
   *   ACTIVE    → SUSPENDED  (reason required)
   *   SUSPENDED → ACTIVE     (reactivation; subscription/inventory untouched)
   * ARCHIVED is terminal and cannot be changed through this endpoint.
   *
   * Suspension never deletes data; reactivation only flips `status`.
   */
  async updateBusinessStatus(
    actorUserId: string,
    businessId: string,
    dto: BusinessStatusActionDto,
  ) {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { id: true, name: true, status: true },
    });
    if (!business) {
      throw new NotFoundException('Business not found');
    }

    const wantsSuspend = dto.action === 'SUSPEND';
    const targetStatus = wantsSuspend ? 'SUSPENDED' : 'ACTIVE';

    if (wantsSuspend && !dto.reason?.trim()) {
      throw new BadRequestException('A reason is required to suspend a business');
    }

    const allowed = wantsSuspend ? business.status === 'ACTIVE' : business.status === 'SUSPENDED';
    if (!allowed) {
      throw new BadRequestException(
        `Cannot ${wantsSuspend ? 'suspend' : 'activate'} a business in status ${business.status}`,
      );
    }

    const action = wantsSuspend
      ? 'platform.business.suspend'
      : dto.action === 'REACTIVATE'
        ? 'platform.business.reactivate'
        : 'platform.business.activate';

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.business.update({
        where: { id: businessId },
        data: { status: targetStatus },
        select: { id: true, name: true, status: true, updatedAt: true },
      });
      await tx.auditEvent.create({
        data: this.auditData({
          actorUserId,
          action,
          targetType: 'Business',
          targetId: businessId,
          businessId,
          before: { status: business.status },
          after: { status: targetStatus },
          metadata: { reason: dto.reason?.trim() || null, businessName: business.name },
        }),
      });
      return row;
    });

    this.logger.log(
      `Platform ${action} by ${actorUserId}: business ${businessId} ${business.status} → ${targetStatus}`,
    );
    return updated;
  }

  // ------------------------------------------------------------------
  // Subscription & payment oversight (read-only — the subscription model
  // remains authoritative; no payment state is mutated here)
  // ------------------------------------------------------------------
  async listSubscriptions(query: ListSubscriptionsQueryDto) {
    const { page, pageSize } = pageParams(query);
    const where: Prisma.SubscriptionWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.billingCycle ? { billingCycle: query.billingCycle } : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.subscription.count({ where }),
      this.prisma.subscription.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...paginate({ page, pageSize }),
        select: {
          id: true,
          status: true,
          billingCycle: true,
          trialEndsAt: true,
          currentPeriodStart: true,
          currentPeriodEnd: true,
          graceEndsAt: true,
          cancelAtPeriodEnd: true,
          cancelledAt: true,
          createdAt: true,
          business: { select: { id: true, name: true, slug: true, status: true } },
          plan: { select: { id: true, code: true, name: true } },
        },
      }),
    ]);

    return { data: rows, page, pageSize, total };
  }

  async listPlans() {
    return this.prisma.plan.findMany({
      orderBy: { code: 'asc' },
      include: {
        features: { orderBy: { featureKey: 'asc' } },
        prices: { orderBy: [{ billingCycle: 'asc' }, { currency: 'asc' }] },
      },
    });
  }

  async listPayments(query: ListPaymentsQueryDto) {
    const { page, pageSize } = pageParams(query);
    const where: Prisma.PaymentAttemptWhereInput = {
      ...(query.status ? { status: query.status } : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.paymentAttempt.count({ where }),
      this.prisma.paymentAttempt.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...paginate({ page, pageSize }),
        select: {
          id: true,
          txRef: true,
          status: true,
          provider: true,
          amount: true,
          currency: true,
          providerReference: true,
          failureReason: true,
          pricingBreakdown: true,
          billingCycle: true,
          createdAt: true,
          expiresAt: true,
          verifiedAt: true,
          business: { select: { id: true, name: true } },
          plan: { select: { code: true, name: true } },
        },
      }),
    ]);

    return { data: rows, page, pageSize, total };
  }

  // ------------------------------------------------------------------
  // Platform user administration (read + platform-role grant/revoke only)
  // ------------------------------------------------------------------
  async listUsers(query: ListUsersQueryDto) {
    const { page, pageSize } = pageParams(query);
    const where: Prisma.UserWhereInput = {
      ...(query.q
        ? {
            OR: [
              { email: { contains: query.q, mode: 'insensitive' } },
              { firstName: { contains: query.q, mode: 'insensitive' } },
              { lastName: { contains: query.q, mode: 'insensitive' } },
              ...(query.q.trim().includes(' ')
                ? [
                    {
                      firstName: {
                        startsWith: query.q.trim().split(/\s+/)[0],
                        mode: 'insensitive' as const,
                      },
                      lastName: {
                        contains: query.q.trim().split(/\s+/).slice(1).join(' '),
                        mode: 'insensitive' as const,
                      },
                    },
                  ]
                : []),
            ],
          }
        : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.platformOnly === 'true' ? { platformRoleId: { not: null } } : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...paginate({ page, pageSize }),
        select: {
          id: true,
          email: true,
          phone: true,
          firstName: true,
          lastName: true,
          status: true,
          preferredLocale: true,
          emailVerifiedAt: true,
          lastLoginAt: true,
          createdAt: true,
          platformRoleId: true,
          platformRoleGrantedAt: true,
          platformRole: { select: { code: true } },
          memberships: {
            select: {
              status: true,
              isOwner: true,
              role: { select: { code: true } },
              business: {
                select: {
                  id: true,
                  name: true,
                  status: true,
                  type: true,
                  subscription: {
                    select: {
                      status: true,
                      plan: { select: { code: true, name: true } },
                    },
                  },
                },
              },
            },
          },
        },
      }),
    ]);

    // Never expose credential/session material — the select above is the
    // allowlist; passwordHash, refreshHash and tokens are structurally absent.
    return {
      data: rows.map((u) => ({
        id: u.id,
        email: u.email,
        phone: u.phone,
        fullName: `${u.firstName} ${u.lastName}`,
        status: u.status,
        preferredLocale: u.preferredLocale,
        emailVerifiedAt: u.emailVerifiedAt,
        lastLoginAt: u.lastLoginAt,
        createdAt: u.createdAt,
        platformRole: u.platformRole?.code ?? null,
        platformRoleGrantedAt: u.platformRoleGrantedAt,
        memberships: u.memberships.map((m) => ({
          businessId: m.business.id,
          businessName: m.business.name,
          businessType: m.business.type,
          businessStatus: m.business.status,
          role: m.role.code,
          membershipStatus: m.status,
          isOwner: m.isOwner,
          subscription: m.business.subscription
            ? {
                status: m.business.subscription.status,
                planCode: m.business.subscription.plan.code,
                planName: m.business.subscription.plan.name,
              }
            : null,
        })),
      })),
      page,
      pageSize,
      total,
    };
  }

  /**
   * Grant or revoke a user's platform role. Only PLATFORM_OWNER exists as a
   * platform-level role today; business roles can never be assigned here.
   * Self-revocation is forbidden to prevent accidental platform lockout.
   */
  async setPlatformRole(actorUserId: string, targetUserId: string, roleCode: string | null) {
    const target = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: {
        id: true,
        email: true,
        status: true,
        platformRoleId: true,
        platformRole: { select: { code: true } },
      },
    });
    if (!target) {
      throw new NotFoundException('User not found');
    }

    if (roleCode === null) {
      if (!target.platformRoleId) {
        throw new BadRequestException('User has no platform role to revoke');
      }
      if (targetUserId === actorUserId) {
        throw new ForbiddenException('You cannot revoke your own platform role');
      }
      await this.prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: targetUserId },
          data: {
            platformRoleId: null,
            platformRoleGrantedAt: null,
            platformRoleGrantedById: null,
          },
        });
        await tx.auditEvent.create({
          data: this.auditData({
            actorUserId,
            action: 'platform.user.platform_role_revoked',
            targetType: 'User',
            targetId: targetUserId,
            before: { platformRole: target.platformRole?.code ?? null },
            after: { platformRole: null },
            metadata: { targetEmail: target.email },
          }),
        });
      });
      this.logger.log(`Platform role revoked from ${target.email} by ${actorUserId}`);
      return { userId: targetUserId, platformRole: null };
    }

    if (roleCode !== 'PLATFORM_OWNER') {
      throw new BadRequestException(`Unsupported platform role: ${roleCode}`);
    }

    const platformRole = await this.prisma.role.findFirst({
      where: { code: 'PLATFORM_OWNER', businessId: null, isSystem: true },
      select: { id: true },
    });
    if (!platformRole) {
      throw new BadRequestException('Platform roles are not initialized');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: targetUserId },
        data: {
          platformRoleId: platformRole.id,
          platformRoleGrantedAt: new Date(),
          platformRoleGrantedById: actorUserId,
        },
      });
      await tx.auditEvent.create({
        data: this.auditData({
          actorUserId,
          action: 'platform.user.platform_role_granted',
          targetType: 'User',
          targetId: targetUserId,
          before: { platformRole: target.platformRole?.code ?? null },
          after: { platformRole: 'PLATFORM_OWNER' },
          metadata: { targetEmail: target.email, targetStatus: target.status },
        }),
      });
    });
    this.logger.log(`PLATFORM_OWNER granted to ${target.email} by ${actorUserId}`);
    return { userId: targetUserId, platformRole: 'PLATFORM_OWNER' };
  }

  // ------------------------------------------------------------------
  // Audit logs — platform.* actions plus optional business-scoped filter
  // ------------------------------------------------------------------
  async listAuditLogs(query: ListAuditLogsQueryDto) {
    const { page, pageSize } = pageParams(query);
    const where: Prisma.AuditEventWhereInput = {
      ...(query.businessId ? { businessId: query.businessId } : {}),
      ...(query.action ? { action: { contains: query.action, mode: 'insensitive' } } : {}),
      // Without a businessId filter, show platform-scoped actions only.
      ...(!query.businessId ? { action: { startsWith: 'platform.' } } : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.auditEvent.count({ where }),
      this.prisma.auditEvent.findMany({
        where,
        orderBy: { occurredAt: 'desc' },
        ...paginate({ page, pageSize }),
        select: {
          id: true,
          action: true,
          actorType: true,
          actorUserId: true,
          targetType: true,
          targetId: true,
          businessId: true,
          outcome: true,
          before: true,
          after: true,
          metadata: true,
          occurredAt: true,
          business: { select: { name: true } },
        },
      }),
    ]);

    return {
      data: rows.map((e) => ({ ...e, businessName: e.business?.name ?? null })),
      page,
      pageSize,
      total,
    };
  }

  // ------------------------------------------------------------------
  // Platform settings — whitelisted keys only, scalar values, audited
  // ------------------------------------------------------------------
  async listSettings() {
    return this.prisma.platformSetting.findMany({ orderBy: { key: 'asc' } });
  }

  async updateSetting(actorUserId: string, key: string, value: unknown) {
    const rule = EDITABLE_SETTINGS[key];
    if (!rule) {
      throw new BadRequestException(`Setting '${key}' is not editable`);
    }
    if (value === undefined) {
      throw new BadRequestException('A value is required');
    }

    if (rule === 'boolean' && typeof value !== 'boolean') {
      throw new BadRequestException(`${key} must be a boolean`);
    }
    if (rule === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) {
      throw new BadRequestException(`${key} must be a number`);
    }
    if (
      rule === 'numberOrNull' &&
      value !== null &&
      (typeof value !== 'number' || !Number.isFinite(value))
    ) {
      throw new BadRequestException(`${key} must be a number or null`);
    }
    if (rule === 'json') {
      // Structural validation for the discount-tier config: an object with a
      // tiers array of { minBusinesses:int>=1, discountPercent:0-100 }.
      const tiers = (value as { tiers?: unknown })?.tiers;
      const valid =
        typeof value === 'object' &&
        value !== null &&
        Array.isArray(tiers) &&
        tiers.every((t) => {
          const row = t as { minBusinesses?: unknown; discountPercent?: unknown };
          return (
            Number.isInteger(row?.minBusinesses) &&
            (row.minBusinesses as number) >= 1 &&
            typeof row?.discountPercent === 'number' &&
            row.discountPercent >= 0 &&
            row.discountPercent <= 100
          );
        });
      if (!valid) {
        throw new BadRequestException(
          `${key} must be { tiers: [{ minBusinesses: int>=1, discountPercent: 0-100 }] }`,
        );
      }
    }

    const existing = await this.prisma.platformSetting.findUnique({ where: { key } });
    if (!existing) {
      throw new NotFoundException('Setting not found');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.platformSetting.update({
        where: { key },
        data: { value: value as Prisma.InputJsonValue, updatedByUserId: actorUserId },
      });
      await tx.auditEvent.create({
        data: this.auditData({
          actorUserId,
          action: 'platform.setting.updated',
          targetType: 'PlatformSetting',
          targetId: row.id,
          before: existing.value as Prisma.InputJsonValue,
          after: value as Prisma.InputJsonValue,
          metadata: { key },
        }),
      });
      return row;
    });

    return updated;
  }
}

function startOfMonth(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

function startOfYear(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
}
