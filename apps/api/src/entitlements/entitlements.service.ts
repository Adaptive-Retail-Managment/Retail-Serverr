import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';

/**
 * Server-side subscription entitlement enforcement.
 *
 * The authoritative plan catalog is seeded into Plan/PlanFeature rows by
 * platform-init (mirroring the client SUBSCRIPTION_PLANS). This service is
 * the ONLY place API-mode plan decisions are made — demo-mode plan state
 * never authorizes real operations.
 *
 * Semantics:
 *  - A business WITH a subscription: entitlements come from its plan's
 *    PlanFeature rows. Statuses TRIALING (until trialEndsAt), ACTIVE and
 *    PAST_DUE grant access; SUSPENDED / CANCELLED / EXPIRED deny.
 *  - A business WITHOUT a subscription row: gated module features
 *    (purchasing, employees, ai_insights) are denied — the business has not
 *    chosen a plan. Resource quotas are NOT enforced because no plan defines
 *    a limit (core modules remain usable so the business can subscribe).
 *  - Quotas count ACTIVE branches. Downgrades never delete or deactivate
 *    existing branches; they only block new creations/reactivations while
 *    usage is at/over the limit.
 */

const GRANTING_STATUSES = new Set(['ACTIVE', 'PAST_DUE']);

interface SubscriptionWithPlan {
  id: string;
  status: string;
  trialEndsAt: Date | null;
  plan: {
    id: string;
    code: string;
    name: string;
    status: string;
    features: {
      featureKey: string;
      limitValue: number | null;
      isUnlimited: boolean;
      unit: string | null;
    }[];
  };
}

@Injectable()
export class EntitlementsService {
  private readonly logger = new Logger(EntitlementsService.name);

  constructor(private readonly prisma: PrismaService) {}

  private async loadSubscription(businessId: string): Promise<SubscriptionWithPlan | null> {
    return this.prisma.subscription.findUnique({
      where: { businessId },
      include: { plan: { include: { features: true } } },
    }) as Promise<SubscriptionWithPlan | null>;
  }

  /** True when the subscription status currently grants plan entitlements. */
  private grantsAccess(sub: SubscriptionWithPlan): boolean {
    if (sub.status === 'TRIALING') {
      // An expired trial no longer grants access even before a sweeper
      // flips the status to EXPIRED.
      return !sub.trialEndsAt || sub.trialEndsAt.getTime() > Date.now();
    }
    return GRANTING_STATUSES.has(sub.status);
  }

  private feature(sub: SubscriptionWithPlan, featureKey: string) {
    return sub.plan.features.find((f) => f.featureKey === featureKey) ?? null;
  }

  /**
   * Assert the business's plan includes `featureKey`.
   * Throws ForbiddenException with a machine-readable `code` when denied.
   */
  async assertFeature(businessId: string, featureKey: string): Promise<void> {
    const sub = await this.loadSubscription(businessId);
    if (!sub) {
      throw new ForbiddenException({
        code: 'subscription_required',
        message: 'An active subscription is required for this feature.',
      });
    }
    if (!this.grantsAccess(sub)) {
      throw new ForbiddenException({
        code: 'subscription_inactive',
        plan: sub.plan.name,
        message: `The ${sub.plan.name} subscription is ${sub.status.toLowerCase()} — reactivate it to use this feature.`,
      });
    }
    if (!this.feature(sub, featureKey)) {
      throw new ForbiddenException({
        code: 'plan_feature_missing',
        plan: sub.plan.name,
        feature: featureKey,
        message: `The ${sub.plan.name} plan does not include '${featureKey}'. Upgrade your subscription to use this feature.`,
      });
    }
  }

  /**
   * Assert the business may operate one more ACTIVE branch.
   *
   * `excludeBranchId` is used when reactivating an existing branch so the
   * branch being activated is not counted against itself.
   *
   * No subscription → no defined quota → allowed (see module docs).
   * Inactive subscription → denied. Over-limit existing branches are never
   * deactivated by this check — it only gates NEW active capacity.
   */
  async assertBranchQuota(businessId: string, excludeBranchId?: string): Promise<void> {
    const sub = await this.loadSubscription(businessId);
    if (!sub) return;
    if (!this.grantsAccess(sub)) {
      throw new ForbiddenException({
        code: 'subscription_inactive',
        plan: sub.plan.name,
        message: `The ${sub.plan.name} subscription is ${sub.status.toLowerCase()} — reactivate it to manage branches.`,
      });
    }
    const branchesFeature = this.feature(sub, 'branches');
    if (!branchesFeature || branchesFeature.isUnlimited || branchesFeature.limitValue == null) {
      return;
    }
    const activeCount = await this.prisma.branch.count({
      where: {
        businessId,
        isActive: true,
        ...(excludeBranchId ? { id: { not: excludeBranchId } } : {}),
      },
    });
    if (activeCount >= branchesFeature.limitValue) {
      throw new ForbiddenException({
        code: 'plan_limit_exceeded',
        plan: sub.plan.name,
        limit: branchesFeature.limitValue,
        used: activeCount,
        feature: 'branches',
        message: `The ${sub.plan.name} plan allows ${branchesFeature.limitValue} active branch(es); ${activeCount} are already active. Upgrade your plan to add more branches.`,
      });
    }
    this.logger.debug(
      `Branch quota ok for business ${businessId}: ${activeCount}/${branchesFeature.limitValue} (${sub.plan.name})`,
    );
  }
}
