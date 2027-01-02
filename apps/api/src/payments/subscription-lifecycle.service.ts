import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, SubscriptionStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { NotificationService } from '../notifications/notification.service';

const DEFAULT_INTERVAL_MS = 15 * 60 * 1000;
const STATUSES_CANCELLABLE = ['TRIALING', 'ACTIVE', 'PAST_DUE'] as const;

export interface LifecycleResult {
  cancelled: number;
  expired: number;
  attemptsExpired: number;
  planChangesApplied: number;
}

/**
 * Subscription lifecycle sweeper.
 *
 * Applies the lifecycle rules that cannot happen inside a request:
 *
 *  1. Scheduled cancellation — a subscription with `cancelAtPeriodEnd` whose
 *     `currentPeriodEnd` has passed transitions to CANCELLED. Runs for
 *     TRIALING/ACTIVE/PAST_DUE so a trial cancelled during onboarding ends as
 *     CANCELLED rather than EXPIRED.
 *  2. Trial expiry — a TRIALING subscription whose authoritative
 *     `trialEndsAt` has passed (and which is not scheduled for cancellation)
 *     transitions to EXPIRED. Entitlements already deny an expired trial at
 *     read time; this makes the stored status match reality.
 *  3. Scheduled plan changes — an ACTIVE subscription with a pending
 *     downgrade whose `pendingPlanEffectiveAt` (== currentPeriodEnd) has
 *     passed moves to the target plan. The paid period is not extended and
 *     no charge is made — the next manual renewal uses the new plan's
 *     server-side price.
 *  4. Stale payment attempts — PENDING attempts past `expiresAt` become
 *     EXPIRED, matching the lazy transition verify() already performs.
 *
 * Safety properties:
 *  - Every transition is claimed with a guarded `updateMany` on the current
 *    status inside a transaction; if another instance (or a concurrent
 *    request) already moved the row, count = 0 and no history/audit is
 *    written — reruns and multi-instance deployments are idempotent.
 *  - History + audit rows are written in the same transaction as the
 *    transition, so a crash cannot leave a changed status without its
 *    audit trail (or vice versa).
 *  - PAST_DUE is never auto-suspended: no grace-period policy exists in the
 *    catalog, so the sweeper deliberately leaves PAST_DUE untouched.
 *  - No data is ever deleted; only status fields change.
 */
@Injectable()
export class SubscriptionLifecycleService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SubscriptionLifecycleService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly notifications: NotificationService,
  ) {}

  onModuleInit(): void {
    const intervalMs =
      this.config.get<number>('SUBSCRIPTION_LIFECYCLE_INTERVAL_MS') ?? DEFAULT_INTERVAL_MS;
    // First sweep shortly after boot, then on the configured interval.
    const boot = setTimeout(() => void this.sweep(), 10_000);
    boot.unref?.();
    this.timer = setInterval(() => void this.sweep(), intervalMs);
    this.timer.unref?.();
    this.logger.log(`Subscription lifecycle sweeper every ${intervalMs}ms`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Interval entry point — swallows errors so the timer keeps running. */
  private async sweep(): Promise<void> {
    if (this.running) return; // previous run still in flight
    this.running = true;
    try {
      const result = await this.processDueSubscriptions();
      if (
        result.cancelled ||
        result.expired ||
        result.attemptsExpired ||
        result.planChangesApplied
      ) {
        this.logger.log(
          `Lifecycle sweep: ${result.cancelled} cancelled, ${result.expired} expired, ` +
            `${result.attemptsExpired} stale attempts expired, ` +
            `${result.planChangesApplied} plan changes applied`,
        );
      }
    } catch (err) {
      this.logger.error(
        `Lifecycle sweep failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.running = false;
    }
  }

  /**
   * Process all due lifecycle transitions once. Public so tests and
   * operational tooling can invoke it directly. Idempotent: a second run
   * over the same data performs no writes.
   */
  async processDueSubscriptions(now: Date = new Date()): Promise<LifecycleResult> {
    const result: LifecycleResult = {
      cancelled: 0,
      expired: 0,
      attemptsExpired: 0,
      planChangesApplied: 0,
    };

    const cancellable = await this.prisma.subscription.findMany({
      where: {
        cancelAtPeriodEnd: true,
        currentPeriodEnd: { not: null, lte: now },
        status: { in: [...STATUSES_CANCELLABLE] },
      },
      select: { id: true, businessId: true, planId: true, status: true },
    });
    for (const sub of cancellable) {
      if (await this.transition(sub, 'CANCELLED', now, 'cancel_at_period_end')) {
        result.cancelled += 1;
      }
    }

    const expiredTrials = await this.prisma.subscription.findMany({
      where: {
        status: 'TRIALING',
        cancelAtPeriodEnd: false,
        trialEndsAt: { not: null, lte: now },
      },
      select: { id: true, businessId: true, planId: true, status: true },
    });
    for (const sub of expiredTrials) {
      if (await this.transition(sub, 'EXPIRED', now, 'trial_ended')) {
        result.expired += 1;
      }
    }

    // Scheduled downgrades. Only ACTIVE subscriptions not already scheduled
    // for cancellation qualify — a pending cancellation wins and the stale
    // pending plan fields are cleared by the cancel transition below.
    const planChanges = await this.prisma.subscription.findMany({
      where: {
        status: 'ACTIVE',
        cancelAtPeriodEnd: false,
        pendingPlanId: { not: null },
        pendingPlanEffectiveAt: { not: null, lte: now },
        currentPeriodEnd: { not: null, lte: now },
      },
      select: {
        id: true,
        businessId: true,
        planId: true,
        pendingPlanId: true,
        status: true,
      },
    });
    for (const sub of planChanges) {
      if (await this.applyPlanChange(sub, now)) {
        result.planChangesApplied += 1;
      }
    }

    const staleAttempts = await this.prisma.paymentAttempt.findMany({
      where: { status: 'PENDING', expiresAt: { not: null, lte: now } },
      select: { id: true },
    });
    for (const attempt of staleAttempts) {
      const { count } = await this.prisma.paymentAttempt.updateMany({
        where: { id: attempt.id, status: 'PENDING' },
        data: { status: 'EXPIRED', failureReason: 'Checkout session expired' },
      });
      result.attemptsExpired += count;
    }

    return result;
  }

  /**
   * Apply a scheduled downgrade: move the subscription to its pending plan
   * and clear the pending fields. Guarded updateMany on the still-pending
   * target plan makes concurrent owner edits (cancel/replace) and reruns
   * safe — only the caller that still sees the same pendingPlanId wins.
   * The paid period end is left untouched: the next manual renewal simply
   * uses the new plan's price.
   */
  private async applyPlanChange(
    sub: {
      id: string;
      businessId: string;
      planId: string;
      pendingPlanId: string | null;
      status: SubscriptionStatus;
    },
    now: Date,
  ): Promise<boolean> {
    if (!sub.pendingPlanId) return false;
    const targetPlanId = sub.pendingPlanId;
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.subscription.updateMany({
        where: {
          id: sub.id,
          status: 'ACTIVE',
          pendingPlanId: targetPlanId,
        },
        data: {
          planId: targetPlanId,
          pendingPlanId: null,
          pendingPlanEffectiveAt: null,
        },
      });
      if (count === 0) return false; // cancelled/replaced/concurrently applied

      await tx.subscriptionHistory.create({
        data: {
          businessId: sub.businessId,
          subscriptionId: sub.id,
          eventType: 'PLAN_CHANGED',
          fromPlanId: sub.planId,
          toPlanId: targetPlanId,
          effectiveAt: now,
          metadata: {
            reason: 'scheduled_downgrade_applied',
            effectiveAt: now.toISOString(),
          },
        } as Prisma.SubscriptionHistoryUncheckedCreateInput,
      });
      await tx.auditEvent.create({
        data: {
          businessId: sub.businessId,
          actorType: 'SYSTEM',
          action: 'subscription.plan_changed',
          targetType: 'Subscription',
          targetId: sub.id,
          outcome: 'SUCCESS',
          metadata: {
            reason: 'scheduled_downgrade_applied',
            fromPlanId: sub.planId,
            toPlanId: targetPlanId,
          },
        } as Prisma.AuditEventUncheckedCreateInput,
      });
      return true;
    });
  }

  /**
   * Claim a single subscription transition. Returns true when this caller
   * performed the transition (and therefore wrote history + audit).
   */
  private async transition(
    sub: { id: string; businessId: string; planId: string; status: SubscriptionStatus },
    to: 'CANCELLED' | 'EXPIRED',
    now: Date,
    reason: string,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.subscription.updateMany({
        where: { id: sub.id, status: sub.status },
        // A cancelled/expired subscription must not keep a stale pending
        // plan change around.
        data: { status: to, pendingPlanId: null, pendingPlanEffectiveAt: null },
      });
      if (count === 0) return false; // another worker/request already moved it

      const eventType = to === 'CANCELLED' ? 'CANCELLED' : 'EXPIRED';
      await tx.subscriptionHistory.create({
        data: {
          businessId: sub.businessId,
          subscriptionId: sub.id,
          eventType,
          fromPlanId: sub.planId,
          toPlanId: sub.planId,
          effectiveAt: now,
          metadata: { reason, fromStatus: sub.status, effectiveAt: now.toISOString() },
        } as Prisma.SubscriptionHistoryUncheckedCreateInput,
      });
      await tx.auditEvent.create({
        data: {
          businessId: sub.businessId,
          actorType: 'SYSTEM',
          action: `subscription.${to.toLowerCase()}`,
          targetType: 'Subscription',
          targetId: sub.id,
          outcome: 'SUCCESS',
          metadata: { reason, fromStatus: sub.status, toStatus: to },
        } as Prisma.AuditEventUncheckedCreateInput,
      });

      // Fire subscription notification outside the transaction
      void this.notifications
        .notifyBusinessManagers(sub.businessId, {
          category: 'subscription',
          title: to === 'CANCELLED' ? 'Subscription cancelled' : 'Trial expired',
          body:
            to === 'CANCELLED'
              ? 'Your subscription has been cancelled at the end of the billing period. Renew at any time from the Subscription settings.'
              : 'Your free trial has ended. Renew your subscription to continue using all features.',
          severity: 'WARNING' as const,
          dedupeKey: `subscription.${to.toLowerCase()}:${sub.id}:${now.toISOString().slice(0, 10)}`,
        })
        .catch((err) => this.logger.warn(`Subscription ${to} notification failed: ${String(err)}`));

      return true;
    });
  }
}
