import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';

/**
 * Multi-business owner discount engine.
 *
 * Configuration lives in the `billing.multi_business_discounts`
 * PlatformSetting (JSON): `{ tiers: [{ minBusinesses, discountPercent }] }`.
 * The seeded default is 10% at 2 businesses, 15% at 3, 20% at 4+ — the
 * platform owner can retune it without code changes.
 *
 * Eligibility rules (documented contract):
 *  - A "qualifying business" is one where the user holds an ACTIVE OWNER
 *    membership (isOwner = true) in an ACTIVE business whose subscription
 *    is TRIALING (unexpired), ACTIVE or PAST_DUE. Businesses with no
 *    subscription row, or with SUSPENDED / CANCELLED / EXPIRED
 *    subscriptions, do not qualify — so a lapse drops the owner to a lower
 *    tier on the NEXT payment; already-charged amounts are never altered.
 *  - The discount is resolved fresh at payment-initialize time and stored
 *    on the PaymentAttempt (`pricingBreakdown`), so a single payment can
 *    never receive two discounts and renewals simply re-resolve the
 *    current tier.
 *  - `amount` on the attempt is always the FINAL charged value; the list
 *    price is preserved in `pricingBreakdown.listAmount` and mirrored on
 *    the SubscriptionInvoice (subtotal = list, total = charged).
 */

export interface DiscountTier {
  minBusinesses: number;
  discountPercent: number;
}

export interface DiscountConfig {
  tiers: DiscountTier[];
}

export interface DiscountResolution {
  /** Qualifying businesses counted for this owner right now. */
  eligibleBusinesses: number;
  /** Applied percent (0 when below the first tier). */
  discountPercent: number;
  /** The configured tiers, sorted ascending — for display/explainability. */
  tiers: DiscountTier[];
}

export interface PriceBreakdown extends DiscountResolution {
  listAmount: number;
  discountAmount: number;
  finalAmount: number;
  currency: string;
}

type Db = PrismaService | Prisma.TransactionClient;

/** Fallback used only when the PlatformSetting row is missing/corrupt. */
export const DEFAULT_DISCOUNT_TIERS: readonly DiscountTier[] = [
  { minBusinesses: 2, discountPercent: 10 },
  { minBusinesses: 3, discountPercent: 15 },
  { minBusinesses: 4, discountPercent: 20 },
];

const SUBSCRIPTION_GRANTING = new Set(['TRIALING', 'ACTIVE', 'PAST_DUE']);

function parseTiers(value: unknown): DiscountTier[] {
  const raw =
    typeof value === 'object' && value !== null ? (value as { tiers?: unknown }).tiers : undefined;
  if (!Array.isArray(raw)) return [...DEFAULT_DISCOUNT_TIERS];
  const tiers = raw
    .map((t) => {
      const row = t as { minBusinesses?: unknown; discountPercent?: unknown };
      const min = Number(row?.minBusinesses);
      const pct = Number(row?.discountPercent);
      if (!Number.isFinite(min) || min < 1 || !Number.isFinite(pct) || pct < 0 || pct > 100) {
        return null;
      }
      return { minBusinesses: Math.floor(min), discountPercent: pct };
    })
    .filter((t): t is DiscountTier => t !== null)
    .sort((a, b) => a.minBusinesses - b.minBusinesses);
  return tiers.length > 0 ? tiers : [...DEFAULT_DISCOUNT_TIERS];
}

@Injectable()
export class MultiBusinessDiscountService {
  private readonly logger = new Logger(MultiBusinessDiscountService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Read + validate the configured tiers (PlatformSetting is authoritative). */
  async getConfig(db: Db = this.prisma): Promise<DiscountConfig> {
    const setting = await db.platformSetting.findUnique({
      where: { key: 'billing.multi_business_discounts' },
      select: { value: true },
    });
    return { tiers: parseTiers(setting?.value) };
  }

  /**
   * Count the user's qualifying businesses: ACTIVE owner memberships in
   * ACTIVE businesses whose subscription currently grants access
   * (TRIALING unexpired, ACTIVE or PAST_DUE). One grouped query — no N+1.
   */
  async countEligibleBusinesses(userId: string, db: Db = this.prisma): Promise<number> {
    const memberships = await db.membership.findMany({
      where: {
        userId,
        isOwner: true,
        status: 'ACTIVE',
        business: { status: 'ACTIVE' },
      },
      select: {
        business: {
          select: {
            subscription: { select: { status: true, trialEndsAt: true } },
          },
        },
      },
    });
    const now = Date.now();
    return memberships.filter((m) => {
      const sub = m.business.subscription;
      if (!sub || !SUBSCRIPTION_GRANTING.has(sub.status)) return false;
      if (sub.status === 'TRIALING' && sub.trialEndsAt && sub.trialEndsAt.getTime() <= now) {
        return false;
      }
      return true;
    }).length;
  }

  /** Resolve the discount tier for an owner's current portfolio. */
  async resolveDiscount(userId: string, db: Db = this.prisma): Promise<DiscountResolution> {
    const [config, eligibleBusinesses] = await Promise.all([
      this.getConfig(db),
      this.countEligibleBusinesses(userId, db),
    ]);
    // Highest matching tier wins; tiers are sorted ascending so iterate down.
    let discountPercent = 0;
    for (const tier of config.tiers) {
      if (eligibleBusinesses >= tier.minBusinesses) discountPercent = tier.discountPercent;
    }
    return { eligibleBusinesses, discountPercent, tiers: config.tiers };
  }

  /**
   * Full price breakdown for a list price. Rounds the discount to 2
   * decimals (ETB) so the final amount is always exact; the percent itself
   * is preserved for display.
   */
  async priceBreakdown(
    userId: string,
    listAmount: number,
    currency: string,
    db: Db = this.prisma,
  ): Promise<PriceBreakdown> {
    const resolution = await this.resolveDiscount(userId, db);
    const discountAmount = Math.round(listAmount * (resolution.discountPercent / 100) * 100) / 100;
    const finalAmount = Math.round((listAmount - discountAmount) * 100) / 100;
    if (discountAmount > 0) {
      this.logger.debug(
        `Multi-business discount: ${resolution.discountPercent}% for ${resolution.eligibleBusinesses} businesses on ${listAmount} ${currency}`,
      );
    }
    return { ...resolution, listAmount, discountAmount, finalAmount, currency };
  }
}
