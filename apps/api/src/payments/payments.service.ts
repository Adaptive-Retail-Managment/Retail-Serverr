import { userName } from '../common/user-name';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { BillingCycle, PaymentAttempt, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { MembershipService } from '../business/services/membership.service';
import { MultiBusinessDiscountService } from './multi-business-discount.service';
import type { PriceBreakdown } from './multi-business-discount.service';
import { ChapaProvider } from './chapa.provider';
import { PLAN_CATALOG } from '../platform-init/catalog';
import type { InitializePaymentDto, VerifyPaymentDto } from './dto/payment.dto';
import { NotificationService } from '../notifications/notification.service';

const TRIAL_DAYS_FALLBACK = 14;
const ATTEMPT_TTL_MS = 30 * 60 * 1000;

function addCycle(from: Date, cycle: BillingCycle): Date {
  const end = new Date(from);
  if (cycle === 'ANNUAL') end.setFullYear(end.getFullYear() + 1);
  else end.setMonth(end.getMonth() + 1);
  return end;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly membershipService: MembershipService,
    private readonly discounts: MultiBusinessDiscountService,
    private readonly chapa: ChapaProvider,
    private readonly config: ConfigService,
    private readonly notifications: NotificationService,
  ) {}

  private get apiPublicUrl(): string {
    return (this.config.get<string>('API_PUBLIC_URL') ?? 'http://localhost:4000').replace(
      /\/$/,
      '',
    );
  }

  private get appPublicUrl(): string {
    return (this.config.get<string>('APP_PUBLIC_URL') ?? 'http://localhost:5175').replace(
      /\/$/,
      '',
    );
  }

  /**
   * Resolve the configured billing provider. The platform setting
   * `billing.provider` ('manual' | 'chapa') is authoritative — seeded as
   * 'manual' until Chapa credentials are configured. 'chapa' additionally
   * requires CHAPA_SECRET_KEY; there is no silent fallback.
   */
  private async resolveProvider(): Promise<'chapa'> {
    const setting = await this.prisma.platformSetting.findUnique({
      where: { key: 'billing.provider' },
      select: { value: true },
    });
    const provider =
      typeof setting?.value === 'string'
        ? setting.value
        : (setting?.value as { value?: string })?.value;
    if (provider !== 'chapa') {
      throw new ConflictException(
        'Online payments are not enabled on this platform yet — contact support.',
      );
    }
    if (!this.chapa.isConfigured) {
      throw new ServiceUnavailableException(
        'Payment provider is not configured (CHAPA_SECRET_KEY missing)',
      );
    }
    return 'chapa';
  }

  /**
   * Initialize a Chapa checkout for a plan purchase/renewal.
   * Amount and currency always come from the seeded PlanPrice row —
   * never from the client.
   */
  async initialize(userId: string, dto: InitializePaymentDto, idempotencyKey?: string) {
    await this.resolveProvider();
    await this.membershipService.validateAdminAccess(userId, dto.businessId);

    const plan = await this.prisma.plan.findFirst({
      where: { code: dto.planCode, status: 'ACTIVE', isPublic: true },
      include: { prices: true },
    });
    if (!plan) throw new BadRequestException(`Unknown or inactive plan: ${dto.planCode}`);
    const price = plan.prices.find(
      (p) => p.billingCycle === dto.billingCycle && p.currency === 'ETB' && p.isActive,
    );
    if (!price) {
      throw new BadRequestException(`No ETB ${dto.billingCycle} price for plan ${plan.code}`);
    }

    // A scheduled plan change pins renewal payments to the target plan —
    // paying for any other plan would silently conflict with it.
    const scheduledSub = await this.prisma.subscription.findUnique({
      where: { businessId: dto.businessId },
      select: {
        pendingPlanId: true,
        status: true,
        currentPeriodEnd: true,
        plan: { select: { code: true } },
      },
    });
    if (scheduledSub?.pendingPlanId && scheduledSub.pendingPlanId !== plan.id) {
      throw new ConflictException(
        'A plan change is already scheduled — cancel it or complete payment for the scheduled plan.',
      );
    }

    // Downgrades never take effect through an immediate payment — while a
    // paid period is still running they must be scheduled via
    // POST .../subscription/plan-change and apply at period end. Paying for
    // the already-scheduled target plan stays allowed (it completes the
    // change early at the owner's explicit request).
    if (
      scheduledSub?.status === 'ACTIVE' &&
      scheduledSub.currentPeriodEnd &&
      scheduledSub.currentPeriodEnd.getTime() > Date.now() &&
      this.planRank(plan.code) >= 0 &&
      this.planRank(scheduledSub.plan.code) >= 0 &&
      this.planRank(plan.code) < this.planRank(scheduledSub.plan.code) &&
      scheduledSub.pendingPlanId !== plan.id
    ) {
      throw new ConflictException(
        'Downgrades take effect at the end of the current paid period — schedule the plan change instead of paying now.',
      );
    }

    // Idempotent replay: same key returns the same attempt.
    const key = idempotencyKey?.slice(0, 120) || `init-${randomUUID()}`;
    const existing = await this.prisma.paymentAttempt.findUnique({
      where: { businessId_idempotencyKey: { businessId: dto.businessId, idempotencyKey: key } },
    });
    let effectiveKey = key;
    if (existing) {
      if (existing.status === 'PENDING') {
        // Still pending: resume the same checkout when it exists; a
        // pending attempt without a checkout URL means another initialize
        // is in flight — never create a duplicate for it.
        if (existing.checkoutUrl) {
          return this.toInitializeResponse(existing);
        }
        throw new ConflictException(
          'Payment initialization is already in progress — retry in a moment.',
        );
      }
      if (existing.status === 'SUCCESS') {
        // This exact checkout already completed — replaying it must never
        // start a second charge. Renewals use a fresh idempotency key.
        throw new ConflictException(
          'This payment already completed and the subscription is active — start a new payment for a renewal.',
        );
      }
      // FAILED / CANCELLED / EXPIRED: the key is burned by the
      // (businessId, idempotencyKey) unique constraint, so mint a derived
      // key and fall through — a legitimate retry must remain possible
      // even when the client reuses the same key (e.g. a fixed registration
      // link). The random suffix also makes concurrent retries collide-free.
      effectiveKey = `${key}-r${randomUUID().slice(0, 12)}`.slice(0, 120);
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, firstName: true, lastName: true },
    });

    const txRef = `tx-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
    const now = new Date();

    const outcome = await this.prisma.$transaction(
      async (
        tx,
      ): Promise<
        | { resumed: true; attempt: PaymentAttempt }
        | { resumed: false; attempt: PaymentAttempt; breakdown: PriceBreakdown }
      > => {
        // Serialize initialization per business: concurrent requests (double
        // submit, retry, remount) queue on this advisory lock instead of
        // racing past the pending-attempt check below.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${dto.businessId}, 0))`;

        // One live checkout per business. An unexpired PENDING attempt for
        // the same plan/cycle that already has a checkout URL is resumed
        // (idempotent — the caller is sent back to the same Chapa session).
        // A matching attempt still awaiting its checkout URL means another
        // initialize is in flight; a pending attempt for a different
        // plan/cycle must be completed or cancelled first. Expired attempts
        // (expiresAt passed) never block — the sweeper/lazy verify owns them.
        const pending = await tx.paymentAttempt.findFirst({
          where: {
            businessId: dto.businessId,
            status: 'PENDING',
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
          orderBy: { createdAt: 'desc' },
        });
        if (pending) {
          const samePurchase =
            pending.planId === plan.id && pending.billingCycle === dto.billingCycle;
          if (samePurchase && pending.checkoutUrl) {
            return { resumed: true, attempt: pending };
          }
          throw new ConflictException(
            samePurchase
              ? 'Payment initialization is already in progress — retry in a moment.'
              : 'A payment is already in progress for this business — complete or cancel the pending payment before starting another.',
          );
        }

        // Ensure a subscription row exists (TRIALING until payment verifies).
        let subscription = await tx.subscription.findUnique({
          where: { businessId: dto.businessId },
        });
        if (!subscription) {
          const trialDaysSetting = await tx.platformSetting.findUnique({
            where: { key: 'platform.default_trial_days' },
            select: { value: true },
          });
          const trialDays =
            typeof trialDaysSetting?.value === 'number'
              ? trialDaysSetting.value
              : TRIAL_DAYS_FALLBACK;
          const trialEnd = new Date(now.getTime() + trialDays * 24 * 60 * 60 * 1000);
          subscription = await tx.subscription.create({
            data: {
              businessId: dto.businessId,
              planId: plan.id,
              status: 'TRIALING',
              billingCycle: dto.billingCycle,
              trialStartedAt: now,
              trialEndsAt: trialEnd,
              currentPeriodStart: now,
              currentPeriodEnd: trialEnd,
            },
          });
          await tx.subscriptionHistory.create({
            data: {
              businessId: dto.businessId,
              subscriptionId: subscription.id,
              eventType: 'TRIAL_STARTED',
              toPlanId: plan.id,
              effectiveAt: now,
              actorUserId: userId,
            },
          });
        }

        // Multi-business discount: resolved INSIDE the transaction after the
        // subscription row is ensured, so this business's own TRIALING/ACTIVE
        // subscription counts toward the owner's qualifying portfolio. The
        // breakdown is frozen onto the attempt — renewals re-resolve the
        // current tier and can never inherit a stale discount.
        const breakdown = await this.discounts.priceBreakdown(
          userId,
          Number(price.amount),
          price.currency,
          tx,
        );

        const attempt = await tx.paymentAttempt.create({
          data: {
            businessId: dto.businessId,
            subscriptionId: subscription.id,
            planId: plan.id,
            billingCycle: dto.billingCycle,
            provider: 'CHAPA',
            txRef,
            idempotencyKey: effectiveKey,
            amount: breakdown.finalAmount,
            currency: price.currency,
            status: 'PENDING',
            requestedByUserId: userId,
            expiresAt: new Date(now.getTime() + ATTEMPT_TTL_MS),
            pricingBreakdown: breakdown as unknown as Prisma.InputJsonValue,
          },
        });
        return { resumed: false as const, attempt, breakdown };
      },
    );

    // Resumed an existing pending checkout — nothing new was created and
    // Chapa must not be called again for it.
    if (outcome.resumed) {
      return this.toInitializeResponse(outcome.attempt);
    }
    const { attempt, breakdown } = outcome;

    try {
      const checkout = await this.chapa.initialize({
        amount: breakdown.finalAmount,
        currency: price.currency,
        email: user?.email ?? '',
        firstName: user ? userName(user) : undefined,
        txRef,
        callbackUrl: `${this.apiPublicUrl}/api/v1/payments/webhook`,
        returnUrl: `${this.appPublicUrl}/payment/return?tx_ref=${encodeURIComponent(txRef)}`,
        title: `Modern Manage ${plan.name}`,
      });
      const updated = await this.prisma.paymentAttempt.update({
        where: { id: attempt.id },
        data: {
          checkoutUrl: checkout.checkoutUrl,
          rawPayload: checkout.raw as Prisma.InputJsonValue,
        },
      });
      return this.toInitializeResponse(updated);
    } catch (err) {
      await this.prisma.paymentAttempt.update({
        where: { id: attempt.id },
        data: {
          status: 'FAILED',
          failureReason: err instanceof Error ? err.message.slice(0, 300) : 'checkout failed',
        },
      });
      if (err instanceof ServiceUnavailableException || err instanceof BadGatewayException) {
        throw err;
      }
      throw new BadGatewayException('Payment provider could not start checkout');
    }
  }

  private toInitializeResponse(attempt: PaymentAttempt) {
    const breakdown = attempt.pricingBreakdown as PriceBreakdown | null;
    return {
      txRef: attempt.txRef,
      checkoutUrl: attempt.checkoutUrl,
      amount: Number(attempt.amount),
      currency: attempt.currency,
      status: attempt.status,
      pricing: breakdown
        ? {
            listAmount: breakdown.listAmount,
            discountPercent: breakdown.discountPercent,
            discountAmount: breakdown.discountAmount,
            finalAmount: breakdown.finalAmount,
            eligibleBusinesses: breakdown.eligibleBusinesses,
            currency: breakdown.currency,
          }
        : null,
    };
  }

  /**
   * Verify a payment server-side against Chapa and activate the
   * subscription on success. Idempotent — repeat calls return the same
   * outcome and never double-activate.
   */
  async verify(userId: string, dto: VerifyPaymentDto) {
    // Resolve the attempt first: the Chapa return URL carries only tx_ref,
    // and an owner may hold several businesses — the attempt's own
    // businessId is the authoritative tenant for the admin check.
    const attempt = await this.prisma.paymentAttempt.findFirst({
      where: {
        txRef: dto.txRef,
        ...(dto.businessId ? { businessId: dto.businessId } : {}),
      },
    });
    if (!attempt) throw new NotFoundException('Payment attempt not found');
    await this.membershipService.validateAdminAccess(userId, attempt.businessId);
    return this.verifyAttempt(attempt.id, userId);
  }

  /**
   * Shared verification core used by the authenticated endpoint and the
   * webhook. Always confirms with Chapa — never trusts caller params.
   */
  private async verifyAttempt(attemptId: string, actorUserId?: string) {
    const attempt = await this.prisma.paymentAttempt.findUnique({ where: { id: attemptId } });
    if (!attempt) throw new NotFoundException('Payment attempt not found');
    if (attempt.status === 'SUCCESS') {
      return { status: 'SUCCESS', txRef: attempt.txRef };
    }
    if (attempt.status !== 'PENDING') {
      return { status: attempt.status, txRef: attempt.txRef };
    }
    if (attempt.expiresAt && attempt.expiresAt.getTime() < Date.now()) {
      await this.prisma.paymentAttempt.update({
        where: { id: attempt.id },
        data: { status: 'EXPIRED', failureReason: 'Checkout session expired' },
      });
      return { status: 'EXPIRED', txRef: attempt.txRef };
    }

    const result = await this.chapa.verify(attempt.txRef);

    if (result.status === 'success') {
      // Guard against amount/currency mismatch. Chapa's verify payload has
      // two legitimate shapes depending on account/mode: `amount` is either
      // the merchant amount itself or the customer total including `charge`
      // (the gateway fee). Accept either interpretation — both are read
      // from Chapa's authoritative response, never from the client. When
      // Chapa omits `amount` there is nothing to compare, so the check is
      // skipped (same leniency as before).
      if (result.amount !== undefined) {
        const merchantAmount = result.amount - (result.charge ?? 0);
        const amountMatches = (actual: number) => Math.abs(actual - Number(attempt.amount)) <= 0.01;
        if (!amountMatches(merchantAmount) && !amountMatches(result.amount)) {
          this.logger.error(
            `Amount mismatch for ${attempt.txRef}: expected ${attempt.amount}, got ${result.amount} (charge ${result.charge ?? 0})`,
          );
          await this.prisma.paymentAttempt.update({
            where: { id: attempt.id },
            data: {
              status: 'FAILED',
              failureReason: 'Amount mismatch',
              rawPayload: result.raw as Prisma.InputJsonValue,
            },
          });
          return { status: 'FAILED', txRef: attempt.txRef };
        }
      }
      if (result.currency && result.currency.toUpperCase() !== attempt.currency.toUpperCase()) {
        this.logger.error(
          `Currency mismatch for ${attempt.txRef}: expected ${attempt.currency}, got ${result.currency}`,
        );
        await this.prisma.paymentAttempt.update({
          where: { id: attempt.id },
          data: {
            status: 'FAILED',
            failureReason: 'Currency mismatch',
            rawPayload: result.raw as Prisma.InputJsonValue,
          },
        });
        return { status: 'FAILED', txRef: attempt.txRef };
      }
      await this.activateAttempt(attempt.id, actorUserId ?? attempt.requestedByUserId ?? undefined);
      return { status: 'SUCCESS', txRef: attempt.txRef };
    }

    if (result.status === 'failed' || result.status === 'cancelled') {
      const status = result.status === 'failed' ? 'FAILED' : 'CANCELLED';
      await this.prisma.$transaction(async (tx) => {
        await tx.paymentAttempt.update({
          where: { id: attempt.id },
          data: {
            status,
            failureReason: `Chapa reported ${result.status}`,
            rawPayload: result.raw as Prisma.InputJsonValue,
          },
        });
        await tx.subscriptionHistory.create({
          data: {
            businessId: attempt.businessId,
            subscriptionId: attempt.subscriptionId,
            eventType: 'PAYMENT_FAILED',
            effectiveAt: new Date(),
            actorUserId: actorUserId ?? attempt.requestedByUserId ?? undefined,
            metadata: { txRef: attempt.txRef, outcome: result.status },
          },
        });
      });

      // Notify the user of the payment failure
      if (attempt.requestedByUserId) {
        await this.notifications
          .notify({
            businessId: attempt.businessId,
            recipientUserId: attempt.requestedByUserId,
            category: 'payment',
            title: 'Payment failed',
            body: `Your payment could not be processed (${result.status}). Please check your subscription settings and try again.`,
            severity: 'WARNING' as const,
            dedupeKey: `payment.failed:${attempt.id}`,
          })
          .catch((err) => this.logger.warn(`Payment failure notification error: ${String(err)}`));
      }

      return { status, txRef: attempt.txRef };
    }

    return { status: 'PENDING', txRef: attempt.txRef };
  }

  /**
   * Mark a verified attempt SUCCESS and activate/extend the subscription —
   * all inside one transaction, guarded by the PENDING status check so
   * duplicate callbacks can never double-activate.
   */
  private async activateAttempt(attemptId: string, actorUserId?: string) {
    await this.prisma.$transaction(async (tx) => {
      const attempt = await tx.paymentAttempt.findUnique({ where: { id: attemptId } });
      if (!attempt || attempt.status !== 'PENDING') return; // idempotent

      const now = new Date();
      const periodEnd = addCycle(now, attempt.billingCycle);

      await tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: {
          status: 'SUCCESS',
          verifiedAt: now,
          providerReference: attempt.txRef,
        },
      });

      const subscription = await tx.subscription.findUnique({
        where: { businessId: attempt.businessId },
      });
      const fromPlanId = subscription?.planId ?? null;
      if (subscription) {
        await tx.subscription.update({
          where: { businessId: attempt.businessId },
          data: {
            planId: attempt.planId,
            status: 'ACTIVE',
            billingCycle: attempt.billingCycle,
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
            trialEndsAt: null,
            cancelAtPeriodEnd: false,
            cancelledAt: null,
            // Paying for the scheduled target plan early completes the
            // downgrade immediately — clear the pending change.
            ...(subscription.pendingPlanId === attempt.planId
              ? { pendingPlanId: null, pendingPlanEffectiveAt: null }
              : {}),
          },
        });
      }

      const invoice = await tx.subscriptionInvoice.create({
        data: {
          businessId: attempt.businessId,
          subscriptionId: attempt.subscriptionId,
          number: `INV-${attempt.id.replace(/-/g, '').slice(0, 24)}`,
          periodStart: now,
          periodEnd,
          // List price vs discounted total — the invoice preserves both so
          // revenue reporting and the customer receipt show the discount.
          subtotal:
            (attempt.pricingBreakdown as PriceBreakdown | null)?.listAmount ?? attempt.amount,
          total: attempt.amount,
          currency: attempt.currency,
          status: 'PAID',
          dueAt: now,
          paidAt: now,
        },
      });
      await tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: { invoiceId: invoice.id },
      });

      await tx.subscriptionHistory.create({
        data: {
          businessId: attempt.businessId,
          subscriptionId: attempt.subscriptionId,
          eventType: subscription ? 'RENEWED' : 'ACTIVATED',
          fromPlanId,
          toPlanId: attempt.planId,
          effectiveAt: now,
          actorUserId: actorUserId ?? attempt.requestedByUserId ?? undefined,
          metadata: {
            txRef: attempt.txRef,
            amount: Number(attempt.amount),
            currency: attempt.currency,
          },
        },
      });

      await tx.auditEvent.create({
        data: {
          businessId: attempt.businessId,
          actorType: 'USER',
          actorUserId: actorUserId ?? attempt.requestedByUserId ?? undefined,
          action: 'payment.succeeded',
          targetType: 'PaymentAttempt',
          targetId: attempt.id,
          outcome: 'SUCCESS',
          metadata: {
            txRef: attempt.txRef,
            planId: attempt.planId,
            amount: Number(attempt.amount),
          },
        },
      });
    });
    this.logger.log(`Payment ${attemptId} verified — subscription activated`);

    // Fire payment-success notification outside the transaction so a
    // notification delivery failure never rolls back the activation.
    try {
      const attempt = await this.prisma.paymentAttempt.findUnique({
        where: { id: attemptId },
        select: { businessId: true, requestedByUserId: true, amount: true, currency: true },
      });
      if (attempt?.requestedByUserId) {
        await this.notifications.notify({
          businessId: attempt.businessId,
          recipientUserId: attempt.requestedByUserId,
          category: 'payment',
          title: 'Payment successful',
          body: `Your payment of ${Number(attempt.amount).toLocaleString()} ${attempt.currency} was processed successfully. Your subscription is now active.`,
          severity: 'INFO',
          dedupeKey: `payment.success:${attemptId}`,
        });
      }
    } catch (err) {
      this.logger.warn(
        `Payment success notification failed for attempt ${attemptId}: ${String(err)}`,
      );
    }
  }

  /**
   * Chapa server-to-server webhook. Always 200s after recording; the
   * authoritative state change still goes through Chapa /verify, so a
   * forged webhook cannot activate anything. Duplicate provider events
   * are recorded once and ignored.
   */
  async handleWebhook(body: unknown, signatureHeader: string | undefined, rawBody?: string) {
    const payload = (body ?? {}) as Record<string, unknown>;
    const txRef = String(payload.tx_ref ?? payload.txRef ?? '');
    const eventType = String(payload.event ?? payload.event_type ?? 'unknown').slice(0, 80);
    const providerEventId = `${txRef}:${eventType}`.slice(0, 120);

    const attempt = txRef
      ? await this.prisma.paymentAttempt.findUnique({ where: { txRef } })
      : null;

    const signatureValid = this.verifySignature(body, signatureHeader, rawBody);

    const duplicate = await this.prisma.paymentWebhookEvent.findFirst({
      where: { provider: 'CHAPA', providerEventId },
      select: { id: true },
    });
    if (duplicate) {
      return { received: true, duplicate: true };
    }

    let event;
    try {
      event = await this.prisma.paymentWebhookEvent.create({
        data: {
          businessId: attempt?.businessId ?? null,
          attemptId: attempt?.id ?? null,
          provider: 'CHAPA',
          providerEventId,
          eventType,
          txRef: txRef.slice(0, 120),
          signatureValid,
          status: 'RECEIVED',
          payload: (body ?? {}) as Prisma.InputJsonValue,
        },
      });
    } catch {
      // @@unique([provider, providerEventId]) — concurrent duplicate delivery.
      return { received: true, duplicate: true };
    }

    if (!attempt) {
      await this.prisma.paymentWebhookEvent.update({
        where: { id: event.id },
        data: { status: 'IGNORED' },
      });
      return { received: true, ignored: true };
    }

    try {
      const result = await this.verifyAttempt(attempt.id);
      await this.prisma.paymentWebhookEvent.update({
        where: { id: event.id },
        data: { status: result.status === 'SUCCESS' ? 'PROCESSED' : 'IGNORED' },
      });
    } catch (err) {
      this.logger.error(`Webhook verification failed for ${txRef}: ${String(err)}`);
      await this.prisma.paymentWebhookEvent.update({
        where: { id: event.id },
        data: { status: 'FAILED' },
      });
    }
    return { received: true };
  }

  /**
   * Owner-facing subscription overview: current subscription + plan,
   * active-branch usage against the plan quota, and recent payment
   * attempts. Read-only — enforcement lives in EntitlementsService.
   */
  async getSubscriptionOverview(userId: string, businessId: string) {
    await this.membershipService.validateAdminAccess(userId, businessId);

    const subscription = await this.prisma.subscription.findUnique({
      where: { businessId },
      include: {
        plan: {
          include: {
            features: { select: { featureKey: true, limitValue: true, isUnlimited: true } },
          },
        },
        pendingPlan: { include: { prices: true } },
      },
    });

    const [activeBranchCount, attempts] = await Promise.all([
      this.prisma.branch.count({ where: { businessId, isActive: true } }),
      this.prisma.paymentAttempt.findMany({
        where: { businessId },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: {
          id: true,
          txRef: true,
          planId: true,
          billingCycle: true,
          amount: true,
          currency: true,
          status: true,
          createdAt: true,
          verifiedAt: true,
        },
      }),
    ]);

    const planAttempts = attempts.length
      ? await this.prisma.plan.findMany({
          where: { id: { in: [...new Set(attempts.map((a) => a.planId))] } },
          select: { id: true, code: true, name: true },
        })
      : [];
    const planById = new Map(planAttempts.map((p) => [p.id, p]));

    const branchesFeature = subscription?.plan.features.find((f) => f.featureKey === 'branches');
    const branchLimit =
      branchesFeature && !branchesFeature.isUnlimited ? branchesFeature.limitValue : null;

    return {
      subscription: subscription
        ? {
            id: subscription.id,
            planCode: subscription.plan.code,
            planName: subscription.plan.name,
            status: subscription.status,
            billingCycle: subscription.billingCycle,
            trialEndsAt: subscription.trialEndsAt,
            currentPeriodStart: subscription.currentPeriodStart,
            currentPeriodEnd: subscription.currentPeriodEnd,
            cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
            createdAt: subscription.createdAt,
          }
        : null,
      usage: {
        activeBranches: activeBranchCount,
        branchLimit,
      },
      pendingPlanChange: this.pendingPlanChangeView(subscription),
      attempts: attempts.map((a) => ({
        id: a.id,
        txRef: a.txRef,
        planCode: planById.get(a.planId)?.code ?? null,
        planName: planById.get(a.planId)?.name ?? null,
        billingCycle: a.billingCycle,
        amount: Number(a.amount),
        currency: a.currency,
        status: a.status,
        createdAt: a.createdAt,
        verifiedAt: a.verifiedAt,
      })),
    };
  }

  /**
   * Owner-facing price quotes for every public plan at a billing cycle,
   * with the caller's current multi-business discount applied. Read-only —
   * initialize re-resolves the discount server-side at charge time, so a
   * stale quote can never under/over-charge.
   */
  async getPricingQuotes(userId: string, businessId: string, billingCycle: BillingCycle) {
    await this.membershipService.validateAdminAccess(userId, businessId);

    const [plans, resolution] = await Promise.all([
      this.prisma.plan.findMany({
        where: { status: 'ACTIVE', isPublic: true },
        include: { prices: true },
        orderBy: { code: 'asc' },
      }),
      this.discounts.resolveDiscount(userId),
    ]);

    const quotes = plans.flatMap((plan) => {
      const price = plan.prices.find(
        (p) => p.billingCycle === billingCycle && p.currency === 'ETB' && p.isActive,
      );
      if (!price) return [];
      const listAmount = Number(price.amount);
      const discountAmount =
        Math.round(listAmount * (resolution.discountPercent / 100) * 100) / 100;
      return [
        {
          planCode: plan.code,
          planName: plan.name,
          listAmount,
          discountPercent: resolution.discountPercent,
          discountAmount,
          finalAmount: Math.round((listAmount - discountAmount) * 100) / 100,
          currency: price.currency,
        },
      ];
    });

    return {
      billingCycle,
      currency: 'ETB',
      eligibleBusinesses: resolution.eligibleBusinesses,
      discountPercent: resolution.discountPercent,
      tiers: resolution.tiers,
      plans: quotes,
    };
  }

  /** Owner action: schedule/undo cancellation at the current period end. */
  async setCancelAtPeriodEnd(userId: string, businessId: string, cancel: boolean) {
    await this.membershipService.validateAdminAccess(userId, businessId);
    const subscription = await this.prisma.subscription.findUnique({
      where: { businessId },
      select: { id: true, status: true },
    });
    if (!subscription) throw new NotFoundException('No subscription for this business');
    if (['CANCELLED', 'EXPIRED', 'SUSPENDED'].includes(subscription.status)) {
      throw new ConflictException(
        `Cannot change cancellation on a ${subscription.status.toLowerCase()} subscription`,
      );
    }
    return this.prisma.subscription.update({
      where: { businessId },
      data: { cancelAtPeriodEnd: cancel, cancelledAt: cancel ? new Date() : null },
    });
  }

  /** Commercial rank from the seeded plan catalog — lower index = lower tier. */
  private planRank(code: string): number {
    return PLAN_CATALOG.findIndex((p) => p.code === code);
  }

  private pendingPlanChangeView(
    subscription: {
      pendingPlanId: string | null;
      pendingPlanEffectiveAt: Date | null;
      billingCycle: BillingCycle;
      pendingPlan?: {
        code: string;
        name: string;
        prices: {
          billingCycle: BillingCycle;
          currency: string;
          amount: unknown;
          isActive: boolean;
        }[];
      } | null;
    } | null,
  ) {
    const pending = subscription?.pendingPlan;
    if (!subscription?.pendingPlanId || !pending || !subscription.pendingPlanEffectiveAt) {
      return null;
    }
    const price = pending.prices.find(
      (p) => p.billingCycle === subscription.billingCycle && p.currency === 'ETB' && p.isActive,
    );
    return {
      planCode: pending.code,
      planName: pending.name,
      effectiveAt: subscription.pendingPlanEffectiveAt,
      renewalAmount: price ? Number(price.amount) : null,
      currency: price?.currency ?? 'ETB',
    };
  }

  /**
   * Owner action: schedule a downgrade to a lower-tier plan. Takes effect
   * at the end of the current paid period — the active plan, period and
   * entitlements are untouched until the lifecycle sweeper applies it.
   * No refund, credit or proration is ever created. Re-submitting the same
   * target is idempotent; a different target replaces the pending change.
   */
  async schedulePlanChange(userId: string, businessId: string, planCode: string) {
    await this.membershipService.validateAdminAccess(userId, businessId);

    const subscription = await this.prisma.subscription.findUnique({
      where: { businessId },
      include: { plan: true },
    });
    if (!subscription) throw new NotFoundException('No subscription for this business');
    if (subscription.status !== 'ACTIVE' || !subscription.currentPeriodEnd) {
      throw new ConflictException(
        'A plan change can only be scheduled on an active paid subscription',
      );
    }
    if (subscription.cancelAtPeriodEnd) {
      throw new ConflictException('Undo the scheduled cancellation before changing plans');
    }

    const target = await this.prisma.plan.findFirst({
      where: { code: planCode, status: 'ACTIVE', isPublic: true },
      include: { prices: true },
    });
    if (!target) throw new BadRequestException(`Unknown or inactive plan: ${planCode}`);
    if (target.id === subscription.planId) {
      throw new BadRequestException('This is already the current plan');
    }
    const currentRank = this.planRank(subscription.plan.code);
    const targetRank = this.planRank(target.code);
    if (currentRank < 0 || targetRank < 0 || targetRank >= currentRank) {
      throw new BadRequestException(
        'Only a downgrade to a lower plan can be scheduled here — upgrades take effect on payment',
      );
    }
    const price = target.prices.find(
      (p) => p.billingCycle === subscription.billingCycle && p.currency === 'ETB' && p.isActive,
    );
    if (!price) {
      throw new BadRequestException(
        `No ETB ${subscription.billingCycle} price for plan ${target.code}`,
      );
    }

    // Idempotent: same target already pending → return it unchanged.
    if (subscription.pendingPlanId === target.id) {
      return this.pendingPlanChangeView({
        ...subscription,
        pendingPlan: target,
      });
    }

    const now = new Date();
    const effectiveAt = subscription.currentPeriodEnd;
    const isReplace = Boolean(subscription.pendingPlanId);
    const change = isReplace ? 'downgrade_modified' : 'downgrade_scheduled';

    await this.prisma.$transaction(async (tx) => {
      await tx.subscription.update({
        where: { businessId },
        data: { pendingPlanId: target.id, pendingPlanEffectiveAt: effectiveAt },
      });
      await tx.subscriptionHistory.create({
        data: {
          businessId,
          subscriptionId: subscription.id,
          eventType: 'PLAN_CHANGED',
          fromPlanId: subscription.planId,
          toPlanId: target.id,
          effectiveAt: now,
          actorUserId: userId,
          metadata: {
            change,
            scheduledEffectiveAt: effectiveAt.toISOString(),
            renewalAmount: Number(price.amount),
            currency: price.currency,
          },
        },
      });
      await tx.auditEvent.create({
        data: {
          businessId,
          actorType: 'USER',
          actorUserId: userId,
          action: `subscription.${change}`,
          targetType: 'Subscription',
          targetId: subscription.id,
          outcome: 'SUCCESS',
          metadata: {
            fromPlanId: subscription.planId,
            toPlanId: target.id,
            effectiveAt: effectiveAt.toISOString(),
          },
        },
      });
    });

    this.logger.log(
      `Plan change ${change} for business ${businessId}: ${subscription.plan.code} → ${target.code} effective ${effectiveAt.toISOString()}`,
    );
    return this.pendingPlanChangeView({
      ...subscription,
      pendingPlanId: target.id,
      pendingPlanEffectiveAt: effectiveAt,
      pendingPlan: target,
    });
  }

  /** Owner action: cancel a pending plan change before its effective date. */
  async cancelPlanChange(userId: string, businessId: string) {
    await this.membershipService.validateAdminAccess(userId, businessId);

    const subscription = await this.prisma.subscription.findUnique({
      where: { businessId },
      include: { plan: true, pendingPlan: true },
    });
    if (!subscription?.pendingPlanId || !subscription.pendingPlan) {
      throw new ConflictException('No pending plan change to cancel');
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.subscription.update({
        where: { businessId },
        data: { pendingPlanId: null, pendingPlanEffectiveAt: null },
      });
      await tx.subscriptionHistory.create({
        data: {
          businessId,
          subscriptionId: subscription.id,
          eventType: 'PLAN_CHANGED',
          fromPlanId: subscription.planId,
          toPlanId: subscription.pendingPlanId,
          effectiveAt: now,
          actorUserId: userId,
          metadata: {
            change: 'downgrade_cancelled',
            cancelledScheduledEffectiveAt:
              subscription.pendingPlanEffectiveAt?.toISOString() ?? null,
          },
        },
      });
      await tx.auditEvent.create({
        data: {
          businessId,
          actorType: 'USER',
          actorUserId: userId,
          action: 'subscription.downgrade_cancelled',
          targetType: 'Subscription',
          targetId: subscription.id,
          outcome: 'SUCCESS',
          metadata: {
            fromPlanId: subscription.planId,
            cancelledPlanId: subscription.pendingPlanId,
          },
        },
      });
    });

    this.logger.log(`Pending plan change cancelled for business ${businessId}`);
    return { cancelled: true };
  }

  /** Owner action: cancel a still-PENDING payment attempt. */
  async cancelAttempt(userId: string, businessId: string, attemptId: string) {
    await this.membershipService.validateAdminAccess(userId, businessId);
    const attempt = await this.prisma.paymentAttempt.findFirst({
      where: { id: attemptId, businessId },
    });
    if (!attempt) throw new NotFoundException('Payment attempt not found');
    if (attempt.status !== 'PENDING') {
      throw new ConflictException(`Attempt is already ${attempt.status.toLowerCase()}`);
    }
    return this.prisma.paymentAttempt.update({
      where: { id: attempt.id },
      data: { status: 'CANCELLED', failureReason: 'Cancelled by owner' },
    });
  }

  private verifySignature(
    body: unknown,
    signatureHeader: string | undefined,
    rawBody?: string,
  ): boolean {
    const secret = this.config.get<string>('CHAPA_WEBHOOK_SECRET');
    if (!secret || !signatureHeader) return false;
    // Prefer the exact request bytes Chapa signed; JSON.stringify is only a
    // fallback for callers/tests without raw-body capture and will not match
    // a real Chapa signature (key order/whitespace differ).
    const raw = rawBody ?? (typeof body === 'string' ? body : JSON.stringify(body ?? {}));
    const expected = createHmac('sha256', secret).update(raw).digest('hex');
    const provided = signatureHeader.replace(/^sha256=/, '');
    try {
      return timingSafeEqual(Buffer.from(expected), Buffer.from(provided));
    } catch {
      return false;
    }
  }
}
