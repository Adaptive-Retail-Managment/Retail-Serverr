import type { PrismaService } from '../database/prisma.service';
import { MultiBusinessDiscountService } from './multi-business-discount.service';

/**
 * In-memory Prisma stub covering the two queries the discount engine uses:
 * platformSetting.findUnique and membership.findMany (with nested business
 * subscription select). Mirrors Prisma's "missing row → null" semantics.
 */
function makePrisma(opts: {
  tiers?: unknown;
  memberships?: Array<{
    subscription?: { status: string; trialEndsAt?: Date | null } | null;
    businessStatus?: string;
  }>;
}) {
  const now = Date.now();
  return {
    platformSetting: {
      findUnique: jest.fn(async () =>
        opts.tiers === undefined ? null : { value: { tiers: opts.tiers } },
      ),
    },
    membership: {
      findMany: jest.fn(async () =>
        (opts.memberships ?? []).map((m) => ({
          business: {
            subscription: m.subscription
              ? {
                  status: m.subscription.status,
                  trialEndsAt:
                    m.subscription.trialEndsAt === undefined
                      ? new Date(now + 86400_000)
                      : m.subscription.trialEndsAt,
                }
              : null,
          },
        })),
      ),
    },
  } as unknown as PrismaService;
}

const OWNER_MEMBERSHIP = { subscription: { status: 'ACTIVE' } };

describe('MultiBusinessDiscountService', () => {
  it('returns 0% for a single-business owner', async () => {
    const svc = new MultiBusinessDiscountService(makePrisma({ memberships: [OWNER_MEMBERSHIP] }));
    const res = await svc.resolveDiscount('u1');
    expect(res.eligibleBusinesses).toBe(1);
    expect(res.discountPercent).toBe(0);
  });

  it('applies 10% at 2 businesses, 15% at 3, 20% at 4+ (default tiers)', async () => {
    const cases: Array<[number, number]> = [
      [1, 0],
      [2, 10],
      [3, 15],
      [4, 20],
      [6, 20],
    ];
    for (const [count, pct] of cases) {
      const svc = new MultiBusinessDiscountService(
        makePrisma({
          memberships: Array.from({ length: count }, () => ({
            subscription: { status: 'ACTIVE' },
          })),
        }),
      );
      const res = await svc.resolveDiscount('u1');
      expect(res.eligibleBusinesses).toBe(count);
      expect(res.discountPercent).toBe(pct);
    }
  });

  it('uses configured tiers from PlatformSetting, not hardcoded values', async () => {
    const svc = new MultiBusinessDiscountService(
      makePrisma({
        tiers: [
          { minBusinesses: 2, discountPercent: 5 },
          { minBusinesses: 3, discountPercent: 50 },
        ],
        memberships: Array.from({ length: 3 }, () => ({
          subscription: { status: 'ACTIVE' },
        })),
      }),
    );
    const res = await svc.resolveDiscount('u1');
    expect(res.discountPercent).toBe(50);
  });

  it('falls back to default tiers when the setting is missing or corrupt', async () => {
    const missing = new MultiBusinessDiscountService(
      makePrisma({ memberships: [OWNER_MEMBERSHIP] }),
    );
    // no membership subscription → 0 eligible anyway; test config path separately
    const corrupt = new MultiBusinessDiscountService(
      makePrisma({ tiers: 'garbage', memberships: [OWNER_MEMBERSHIP] }),
    );
    const cfg = await corrupt.getConfig();
    expect(cfg.tiers).toEqual([
      { minBusinesses: 2, discountPercent: 10 },
      { minBusinesses: 3, discountPercent: 15 },
      { minBusinesses: 4, discountPercent: 20 },
    ]);
    expect(await missing.getConfig()).toEqual(cfg);
  });

  it('does not count businesses with no subscription or non-granting status', async () => {
    const svc = new MultiBusinessDiscountService(
      makePrisma({
        memberships: [
          { subscription: { status: 'ACTIVE' } }, // qualifies
          { subscription: null }, // no subscription → excluded
          { subscription: { status: 'CANCELLED' } },
          { subscription: { status: 'EXPIRED' } },
          { subscription: { status: 'SUSPENDED' } },
          { subscription: { status: 'TRIALING', trialEndsAt: new Date(Date.now() - 1000) } }, // expired trial
        ],
      }),
    );
    const res = await svc.resolveDiscount('u1');
    expect(res.eligibleBusinesses).toBe(1);
    expect(res.discountPercent).toBe(0);
  });

  it('counts unexpired TRIALING and PAST_DUE subscriptions', async () => {
    const svc = new MultiBusinessDiscountService(
      makePrisma({
        memberships: [
          { subscription: { status: 'TRIALING', trialEndsAt: new Date(Date.now() + 60_000) } },
          { subscription: { status: 'PAST_DUE' } },
        ],
      }),
    );
    const res = await svc.resolveDiscount('u1');
    expect(res.eligibleBusinesses).toBe(2);
    expect(res.discountPercent).toBe(10);
  });

  it('computes an exact 2-decimal price breakdown for monthly and yearly amounts', async () => {
    const svc = new MultiBusinessDiscountService(
      makePrisma({
        memberships: Array.from({ length: 4 }, () => ({
          subscription: { status: 'ACTIVE' },
        })),
      }),
    );
    const monthly = await svc.priceBreakdown('u1', 1499, 'ETB');
    expect(monthly.discountPercent).toBe(20);
    expect(monthly.discountAmount).toBe(299.8);
    expect(monthly.finalAmount).toBe(1199.2);

    const yearly = await svc.priceBreakdown('u1', 14990, 'ETB');
    expect(yearly.discountAmount).toBe(2998);
    expect(yearly.finalAmount).toBe(11992);
  });

  it('rounds fractional discounts to 2 decimals without double-discounting', async () => {
    const svc = new MultiBusinessDiscountService(
      makePrisma({
        tiers: [{ minBusinesses: 1, discountPercent: 33.33 }],
        memberships: [OWNER_MEMBERSHIP],
      }),
    );
    const res = await svc.priceBreakdown('u1', 100, 'ETB');
    expect(res.discountAmount).toBe(33.33);
    expect(res.finalAmount).toBe(66.67);
    // listAmount is preserved for audit; final is what gets charged once
    expect(res.listAmount).toBe(100);
  });
});
