/* eslint-disable @typescript-eslint/no-explicit-any -- Prisma/Chapa mocks in unit tests */
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
// Jest globals (jest.config.cjs).
import { PaymentsService } from './payments.service';

/**
 * PaymentsService unit tests — Prisma and Chapa are mocked; the assertions
 * focus on authorization, server-side amounts, idempotency and the
 * "no activation before verified payment" invariant.
 */

const OWNER = { membershipId: 'm1', roleCode: 'OWNER', isOwner: true, status: 'ACTIVE' };

function makePrisma() {
  const store = {
    settings: new Map<string, unknown>([
      ['billing.provider', 'chapa'],
      ['platform.default_trial_days', 14],
    ]),
    plans: [
      {
        id: 'plan-starter',
        code: 'starter',
        name: 'Starter',
        status: 'ACTIVE',
        isPublic: true,
        prices: [
          { billingCycle: 'MONTHLY', currency: 'ETB', amount: 499, isActive: true },
          { billingCycle: 'ANNUAL', currency: 'ETB', amount: 4990, isActive: true },
        ],
      },
      {
        id: 'plan-growth',
        code: 'growth',
        name: 'Growth',
        status: 'ACTIVE',
        isPublic: true,
        prices: [
          { billingCycle: 'MONTHLY', currency: 'ETB', amount: 1499, isActive: true },
          { billingCycle: 'ANNUAL', currency: 'ETB', amount: 14990, isActive: true },
        ],
      },
      {
        id: 'plan-business',
        code: 'business',
        name: 'Business',
        status: 'ACTIVE',
        isPublic: true,
        prices: [
          { billingCycle: 'MONTHLY', currency: 'ETB', amount: 2999, isActive: true },
          { billingCycle: 'ANNUAL', currency: 'ETB', amount: 29990, isActive: true },
        ],
      },
    ],
    subscriptions: new Map<string, any>(),
    attempts: new Map<string, any>(),
    activeBranches: 1,
    invoices: [] as any[],
    history: [] as any[],
    audits: [] as any[],
    webhooks: [] as any[],
  };

  const prisma: any = {
    platformSetting: {
      findUnique: jest.fn(async ({ where }: any) => {
        const v = store.settings.get(where.key);
        return v === undefined ? null : { value: v };
      }),
    },
    plan: {
      findFirst: jest.fn(
        async ({ where }: any) =>
          store.plans.find((p) => p.code === where.code && p.status === where.status) ?? null,
      ),
      findMany: jest.fn(async ({ where }: any = {}) =>
        store.plans.filter((p) => !where?.id?.in || where.id.in.includes(p.id)),
      ),
    },
    branch: {
      count: jest.fn(async () => store.activeBranches ?? 1),
    },
    user: {
      findUnique: jest.fn(async () => ({ email: 'o@x.et', fullName: 'Owner One' })),
    },
    paymentAttempt: {
      findUnique: jest.fn(async ({ where }: any) => {
        if (where.txRef)
          return [...store.attempts.values()].find((a) => a.txRef === where.txRef) ?? null;
        if (where.businessId_idempotencyKey) {
          const { businessId, idempotencyKey } = where.businessId_idempotencyKey;
          return (
            [...store.attempts.values()].find(
              (a) => a.businessId === businessId && a.idempotencyKey === idempotencyKey,
            ) ?? null
          );
        }
        if (where.id) return store.attempts.get(where.id) ?? null;
        return null;
      }),
      findFirst: jest.fn(
        async ({ where }: any) =>
          [...store.attempts.values()].find((a) => {
            if (where.id !== undefined && a.id !== where.id) return false;
            if (where.txRef !== undefined && a.txRef !== where.txRef) return false;
            if (where.businessId !== undefined && a.businessId !== where.businessId) return false;
            if (where.status !== undefined && a.status !== where.status) return false;
            return true;
          }) ?? null,
      ),
      findMany: jest.fn(async ({ where, take }: any = {}) =>
        [...store.attempts.values()]
          .filter((a) => !where?.businessId || a.businessId === where.businessId)
          .slice(0, take ?? 20),
      ),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: `att-${store.attempts.size + 1}`, checkoutUrl: null, ...data };
        store.attempts.set(row.id, row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const row = store.attempts.get(where.id);
        Object.assign(row, data);
        return row;
      }),
    },
    subscription: {
      findUnique: jest.fn(
        async ({ where }: any) => store.subscriptions.get(where.businessId) ?? null,
      ),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: `sub-${store.subscriptions.size + 1}`, ...data };
        store.subscriptions.set(row.businessId, row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const row = store.subscriptions.get(where.businessId);
        Object.assign(row, data);
        return row;
      }),
    },
    subscriptionHistory: {
      create: jest.fn(async ({ data }: any) => (store.history.push(data), data)),
    },
    subscriptionInvoice: {
      create: jest.fn(async ({ data }: any) => {
        const row = { id: `inv-${store.invoices.length + 1}`, ...data };
        store.invoices.push(row);
        return row;
      }),
    },
    auditEvent: { create: jest.fn(async ({ data }: any) => (store.audits.push(data), data)) },
    paymentWebhookEvent: {
      findFirst: jest.fn(
        async ({ where }: any) =>
          store.webhooks.find(
            (w) => w.provider === where.provider && w.providerEventId === where.providerEventId,
          ) ?? null,
      ),
      create: jest.fn(async ({ data }: any) => {
        if (
          store.webhooks.some(
            (w) => w.provider === data.provider && w.providerEventId === data.providerEventId,
          )
        ) {
          const err = new Error('Unique constraint failed');
          (err as any).code = 'P2002';
          throw err;
        }
        store.webhooks.push(data);
        return { id: `wh-${store.webhooks.length}`, ...data };
      }),
      update: jest.fn(async () => ({})),
    },
    $transaction: jest.fn(async (cb: any) => cb(prisma)),
    $executeRaw: jest.fn(async () => 0),
  };
  return { prisma, store };
}

function makeService(overrides?: { provider?: string; chapa?: Partial<any> }) {
  const { prisma, store } = makePrisma();
  if (overrides?.provider) store.settings.set('billing.provider', overrides.provider);
  const chapa = {
    isConfigured: true,
    initialize: jest.fn(async () => ({ checkoutUrl: 'https://checkout.chapa.co/x', raw: {} })),
    verify: jest.fn(async (txRef: string) => {
      const a = [...store.attempts.values()].find((x) => x.txRef === txRef);
      return {
        status: 'success',
        amount: Number(a?.amount ?? 1499),
        currency: 'ETB',
        raw: {},
      };
    }),
    ...overrides?.chapa,
  };
  const membership = { validateAdminAccess: jest.fn(async () => OWNER) };
  const discounts = {
    priceBreakdown: jest.fn(async (_u: string, listAmount: number, currency: string) => ({
      eligibleBusinesses: 1,
      discountPercent: 0,
      tiers: [],
      listAmount,
      discountAmount: 0,
      finalAmount: listAmount,
      currency,
    })),
    resolveDiscount: jest.fn(async () => ({
      eligibleBusinesses: 1,
      discountPercent: 0,
      tiers: [],
    })),
  };
  const config = { get: jest.fn(() => undefined) };
  const notifications = {
    notify: jest.fn().mockResolvedValue(undefined),
    notifyBusinessManagers: jest.fn().mockResolvedValue(undefined),
  };
  const service = new PaymentsService(
    prisma,
    membership as any,
    discounts as any,
    chapa as any,
    config as any,
    notifications as any,
  );
  return { service, prisma, store, chapa, membership, discounts };
}

const DTO = { businessId: 'biz-1', planCode: 'growth', billingCycle: 'MONTHLY' as const };

describe('PaymentsService.initialize', () => {
  beforeEach(() => jest.clearAllMocks());

  it('creates a TRIALING subscription and PENDING attempt; amount from PlanPrice', async () => {
    const { service, store, chapa } = makeService();
    const res = await service.initialize('user-1', DTO, 'key-1');
    expect(res.checkoutUrl).toBe('https://checkout.chapa.co/x');
    expect(res.amount).toBe(1499);
    expect(res.txRef).toMatch(/^tx-/);
    const attempt = [...store.attempts.values()][0]!;
    expect(attempt.status).toBe('PENDING');
    expect(attempt.amount).toBe(1499); // server-side price, not client input
    expect(attempt.provider).toBe('CHAPA');
    const sub = store.subscriptions.get('biz-1')!;
    expect(sub.status).toBe('TRIALING'); // not ACTIVE before payment verifies
    expect(chapa.initialize).toHaveBeenCalledWith(
      expect.objectContaining({ txRef: res.txRef, amount: 1499, currency: 'ETB' }),
    );
  });

  it('rejects when billing.provider is manual — no silent fallback', async () => {
    const { service } = makeService({ provider: 'manual' });
    await expect(service.initialize('user-1', DTO)).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects when Chapa secret is missing', async () => {
    const { service, chapa } = makeService({ chapa: { isConfigured: false } });
    await expect(service.initialize('user-1', DTO)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(chapa.initialize).not.toHaveBeenCalled();
  });

  it('is idempotent on Idempotency-Key replay', async () => {
    const { service, chapa } = makeService();
    const first = await service.initialize('user-1', DTO, 'same-key');
    const second = await service.initialize('user-1', DTO, 'same-key');
    expect(second.txRef).toBe(first.txRef);
    expect(chapa.initialize).toHaveBeenCalledTimes(1);
  });

  it('marks the attempt FAILED when checkout cannot start', async () => {
    const { service, store } = makeService({
      chapa: {
        initialize: jest.fn(async () => {
          throw new Error('chapa down');
        }),
      },
    });
    await expect(service.initialize('user-1', DTO)).rejects.toBeDefined();
    const attempt = [...store.attempts.values()][0]!;
    expect(attempt.status).toBe('FAILED');
  });

  it('allows a retry with the same idempotency key after the attempt FAILED', async () => {
    const { service, store, chapa } = makeService();
    await service.initialize('user-1', DTO, 'key-1');
    const attempt = [...store.attempts.values()][0]!;
    attempt.status = 'FAILED';
    // The key is burned by the unique constraint — the service mints a
    // derived key so a legitimate retry still creates a fresh attempt.
    const retry = await service.initialize('user-1', DTO, 'key-1');
    expect(retry.txRef).not.toBe(attempt.txRef);
    expect(store.attempts.size).toBe(2);
    expect(chapa.initialize).toHaveBeenCalledTimes(2);
  });

  it('throws ConflictException when replaying a SUCCESSFUL idempotency key', async () => {
    const { service, store } = makeService();
    await service.initialize('user-1', DTO, 'key-1');
    const attempt = [...store.attempts.values()][0]!;
    attempt.status = 'SUCCESS';
    await expect(service.initialize('user-1', DTO, 'key-1')).rejects.toThrow(ConflictException);
  });

  it('resumes the existing pending attempt instead of creating a duplicate', async () => {
    const { service, store, chapa } = makeService();
    const first = await service.initialize('user-1', DTO, 'key-1');
    // A second user action (new idempotency key, same purchase) must not
    // create a second PENDING attempt or a second Chapa checkout.
    const second = await service.initialize('user-1', DTO, 'key-2');
    expect(second.txRef).toBe(first.txRef);
    expect(second.checkoutUrl).toBe(first.checkoutUrl);
    expect(store.attempts.size).toBe(1);
    expect(chapa.initialize).toHaveBeenCalledTimes(1);
  });

  it('rejects a second pending payment for a different plan', async () => {
    const { service, store, chapa } = makeService();
    await service.initialize('user-1', DTO, 'key-1');
    await expect(
      service.initialize('user-1', { ...DTO, planCode: 'starter' }, 'key-2'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(store.attempts.size).toBe(1);
    expect(chapa.initialize).toHaveBeenCalledTimes(1);
  });

  it('rejects while a matching pending attempt has no checkout URL yet', async () => {
    const { service, store } = makeService();
    const first = await service.initialize('user-1', DTO, 'key-1');
    const attempt = [...store.attempts.values()][0]!;
    attempt.checkoutUrl = null; // checkout call still in flight / crashed
    await expect(service.initialize('user-1', DTO, 'key-2')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(first.txRef).toBe(attempt.txRef);
  });

  it('allows a new attempt once the pending one is no longer PENDING', async () => {
    const { service, store, chapa } = makeService();
    const first = await service.initialize('user-1', DTO, 'key-1');
    const attempt = [...store.attempts.values()][0]!;
    attempt.status = 'FAILED';
    const second = await service.initialize('user-1', DTO, 'key-2');
    expect(second.txRef).not.toBe(first.txRef);
    expect(store.attempts.size).toBe(2);
    expect(chapa.initialize).toHaveBeenCalledTimes(2);
  });
});

describe('PaymentsService.verify', () => {
  it('activates the subscription exactly once on verified success', async () => {
    const { service, store } = makeService();
    const init = await service.initialize('user-1', DTO);
    const subBefore = store.subscriptions.get('biz-1')!;
    expect(subBefore.status).toBe('TRIALING');

    const r1 = await service.verify('user-1', { businessId: 'biz-1', txRef: init.txRef });
    expect(r1.status).toBe('SUCCESS');
    const sub = store.subscriptions.get('biz-1')!;
    expect(sub.status).toBe('ACTIVE');
    expect(sub.planId).toBe('plan-growth');
    expect(sub.currentPeriodEnd.getTime()).toBeGreaterThan(Date.now());
    expect(store.invoices).toHaveLength(1);
    expect(store.invoices[0]!.status).toBe('PAID');
    expect(store.audits.some((a) => a.action === 'payment.succeeded')).toBe(true);

    // Duplicate verification is a no-op — no second invoice/history.
    const invoicesBefore = store.invoices.length;
    const historyBefore = store.history.length;
    const r2 = await service.verify('user-1', { businessId: 'biz-1', txRef: init.txRef });
    expect(r2.status).toBe('SUCCESS');
    expect(store.invoices).toHaveLength(invoicesBefore);
    expect(store.history).toHaveLength(historyBefore);
  });

  it('marks attempt FAILED when Chapa reports failure — subscription stays TRIALING', async () => {
    const { service, store } = makeService({
      chapa: { verify: jest.fn(async () => ({ status: 'failed', raw: {} })) },
    });
    const init = await service.initialize('user-1', DTO);
    const res = await service.verify('user-1', { businessId: 'biz-1', txRef: init.txRef });
    expect(res.status).toBe('FAILED');
    expect(store.subscriptions.get('biz-1')!.status).toBe('TRIALING');
  });

  it('marks attempt FAILED on currency mismatch — subscription stays TRIALING', async () => {
    const { service, store } = makeService({
      chapa: {
        verify: jest.fn(async () => ({
          status: 'success',
          amount: 1499,
          currency: 'USD',
          raw: {},
        })),
      },
    });
    const init = await service.initialize('user-1', DTO);
    const res = await service.verify('user-1', { businessId: 'biz-1', txRef: init.txRef });
    expect(res.status).toBe('FAILED');
    expect([...store.attempts.values()][0]!.failureReason).toBe('Currency mismatch');
    expect(store.subscriptions.get('biz-1')!.status).toBe('TRIALING');
  });

  it('accepts Chapa amount inclusive of gateway charge', async () => {
    // Real sandbox response: amount 1536.48 = 1499 plan price + 37.48 charge.
    const { service, store } = makeService({
      chapa: {
        verify: jest.fn(async () => ({
          status: 'success',
          amount: 1536.48,
          charge: 37.48,
          currency: 'ETB',
          raw: {},
        })),
      },
    });
    const init = await service.initialize('user-1', DTO);
    const res = await service.verify('user-1', { businessId: 'biz-1', txRef: init.txRef });
    expect(res.status).toBe('SUCCESS');
    expect(store.subscriptions.get('biz-1')!.status).toBe('ACTIVE');
  });

  it('resolves the business from the attempt when businessId is omitted', async () => {
    // The Chapa return URL only carries tx_ref — the tenant must come from
    // the attempt, and the admin check must run against that business.
    const { service, store, membership } = makeService();
    const init = await service.initialize('user-1', DTO);
    const res = await service.verify('user-1', { txRef: init.txRef });
    expect(res.status).toBe('SUCCESS');
    expect(membership.validateAdminAccess).toHaveBeenCalledWith('user-1', 'biz-1');
    expect(store.subscriptions.get('biz-1')!.status).toBe('ACTIVE');
  });

  it('rejects verification when businessId does not own the txRef', async () => {
    const { service, store } = makeService();
    const init = await service.initialize('user-1', DTO);
    await expect(
      service.verify('user-1', { businessId: 'biz-other', txRef: init.txRef }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(store.subscriptions.get('biz-1')!.status).toBe('TRIALING');
  });

  it('marks attempt FAILED when Chapa amount matches neither merchant nor total', async () => {
    const { service, store } = makeService({
      chapa: {
        verify: jest.fn(async () => ({
          status: 'success',
          amount: 999,
          charge: 10,
          currency: 'ETB',
          raw: {},
        })),
      },
    });
    const init = await service.initialize('user-1', DTO);
    const res = await service.verify('user-1', { businessId: 'biz-1', txRef: init.txRef });
    expect(res.status).toBe('FAILED');
    expect([...store.attempts.values()][0]!.failureReason).toBe('Amount mismatch');
    expect(store.subscriptions.get('biz-1')!.status).toBe('TRIALING');
  });

  it('expires stale pending attempts', async () => {
    const { service, store } = makeService();
    const init = await service.initialize('user-1', DTO);
    const attempt = [...store.attempts.values()][0]!;
    attempt.expiresAt = new Date(Date.now() - 1000);
    const res = await service.verify('user-1', { businessId: 'biz-1', txRef: init.txRef });
    expect(res.status).toBe('EXPIRED');
    expect(store.subscriptions.get('biz-1')!.status).toBe('TRIALING');
  });

  it('rejects verification for unknown txRef', async () => {
    const { service } = makeService();
    await expect(
      service.verify('user-1', { businessId: 'biz-1', txRef: 'tx-nope' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('PaymentsService.handleWebhook', () => {
  it('activates via webhook after server-side verify and ignores duplicates', async () => {
    const { service, store } = makeService();
    const init = await service.initialize('user-1', DTO);

    const r1 = await service.handleWebhook(
      { tx_ref: init.txRef, event: 'charge.success' },
      undefined,
    );
    expect(r1.received).toBe(true);
    expect(store.subscriptions.get('biz-1')!.status).toBe('ACTIVE');

    // Second delivery of the same provider event → duplicate, no reprocessing.
    const webhookCount = store.webhooks.length;
    const r2 = await service.handleWebhook(
      { tx_ref: init.txRef, event: 'charge.success' },
      undefined,
    );
    expect(r2).toMatchObject({ received: true, duplicate: true });
    expect(store.webhooks).toHaveLength(webhookCount);
  });

  it('ignores webhooks for unknown transactions without state changes', async () => {
    const { service, store } = makeService();
    const res = await service.handleWebhook({ tx_ref: 'tx-unknown', event: 'x' }, undefined);
    expect(res).toMatchObject({ received: true, ignored: true });
    expect(store.subscriptions.size).toBe(0);
  });

  it('verifies HMAC against the raw request body when provided', async () => {
    const { createHmac } = await import('node:crypto');
    const secret = 'whsec-test';
    const { service, store } = makeService();
    (service as any).config.get.mockImplementation((k: string) =>
      k === 'CHAPA_WEBHOOK_SECRET' ? secret : undefined,
    );
    const init = await service.initialize('user-1', DTO);
    const raw = JSON.stringify({ tx_ref: init.txRef, event: 'charge.success' });
    const sig = createHmac('sha256', secret).update(raw).digest('hex');

    const res = await service.handleWebhook(JSON.parse(raw), sig, raw);
    expect(res.received).toBe(true);
    expect(store.webhooks[0]!.signatureValid).toBe(true);
    expect(store.subscriptions.get('biz-1')!.status).toBe('ACTIVE');
  });

  it('marks signatureValid=false for a forged signature but still verifies via Chapa', async () => {
    const { service, store } = makeService();
    (service as any).config.get.mockImplementation((k: string) =>
      k === 'CHAPA_WEBHOOK_SECRET' ? 'whsec-test' : undefined,
    );
    const init = await service.initialize('user-1', DTO);
    const res = await service.handleWebhook(
      { tx_ref: init.txRef, event: 'charge.success' },
      'deadbeef',
      JSON.stringify({ tx_ref: init.txRef, event: 'charge.success' }),
    );
    expect(res.received).toBe(true);
    expect(store.webhooks[0]!.signatureValid).toBe(false);
    // Activation still only happens through authoritative /verify.
    expect(store.subscriptions.get('biz-1')!.status).toBe('ACTIVE');
  });
});

describe('PaymentsService.getSubscriptionOverview', () => {
  it('returns null subscription and zero usage for a business without one', async () => {
    const { service } = makeService();
    const res = await service.getSubscriptionOverview('user-1', 'biz-1');
    expect(res.subscription).toBeNull();
    expect(res.usage).toEqual({ activeBranches: 1, branchLimit: null });
    expect(res.attempts).toEqual([]);
  });

  it('returns plan details, branch quota and recent attempts', async () => {
    const { service, store } = makeService();
    await service.initialize('user-1', DTO);
    await service.verify('user-1', {
      businessId: 'biz-1',
      txRef: [...store.attempts.values()][0]!.txRef,
    });
    store.activeBranches = 2;
    const sub = store.subscriptions.get('biz-1')!;
    sub.plan = {
      code: 'growth',
      name: 'Growth',
      features: [
        { featureKey: 'branches', limitValue: 3, isUnlimited: false },
        { featureKey: 'purchasing', limitValue: null, isUnlimited: true },
      ],
    };

    const res = await service.getSubscriptionOverview('user-1', 'biz-1');
    expect(res.subscription).toMatchObject({
      planCode: 'growth',
      planName: 'Growth',
      status: 'ACTIVE',
      billingCycle: 'MONTHLY',
    });
    expect(res.usage).toEqual({ activeBranches: 2, branchLimit: 3 });
    expect(res.attempts).toHaveLength(1);
    expect(res.attempts[0]).toMatchObject({ planCode: 'growth', status: 'SUCCESS', amount: 1499 });
  });
});

describe('PaymentsService.setCancelAtPeriodEnd', () => {
  it('schedules and undoes cancellation on an active subscription', async () => {
    const { service, store } = makeService();
    await service.initialize('user-1', DTO);
    const txRef = [...store.attempts.values()][0]!.txRef;
    await service.verify('user-1', { businessId: 'biz-1', txRef });

    const r1 = await service.setCancelAtPeriodEnd('user-1', 'biz-1', true);
    expect(r1.cancelAtPeriodEnd).toBe(true);
    expect(r1.cancelledAt).toBeInstanceOf(Date);

    const r2 = await service.setCancelAtPeriodEnd('user-1', 'biz-1', false);
    expect(r2.cancelAtPeriodEnd).toBe(false);
    expect(r2.cancelledAt).toBeNull();
  });

  it('rejects when there is no subscription or it is terminal', async () => {
    const { service, store } = makeService();
    await expect(service.setCancelAtPeriodEnd('user-1', 'biz-1', true)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await service.initialize('user-1', DTO);
    store.subscriptions.get('biz-1')!.status = 'CANCELLED';
    await expect(service.setCancelAtPeriodEnd('user-1', 'biz-1', true)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});

describe('PaymentsService.cancelAttempt', () => {
  it('cancels a PENDING attempt and rejects non-pending ones', async () => {
    const { service, store } = makeService();
    const init = await service.initialize('user-1', DTO);
    const attemptId = [...store.attempts.values()][0]!.id;

    const res = await service.cancelAttempt('user-1', 'biz-1', attemptId);
    expect(res.status).toBe('CANCELLED');
    expect(res.failureReason).toBe('Cancelled by owner');

    await expect(service.cancelAttempt('user-1', 'biz-1', attemptId)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(service.cancelAttempt('user-1', 'biz-1', 'missing-id')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(init.txRef).toMatch(/^tx-/);
  });
});

/** Activate a subscription on `planCode` and attach Prisma-style relations. */
async function activateSubscription(
  service: PaymentsService,
  store: ReturnType<typeof makePrisma>['store'],
  planCode: string,
) {
  const init = await service.initialize('user-1', {
    businessId: 'biz-1',
    planCode,
    billingCycle: 'MONTHLY',
  });
  await service.verify('user-1', { businessId: 'biz-1', txRef: init.txRef });
  const sub = store.subscriptions.get('biz-1')!;
  const planRow = store.plans.find((p: any) => p.id === sub.planId) as any;
  sub.plan = planRow ? { ...planRow, features: planRow.features ?? [] } : planRow;
  const pendingRow: any = sub.pendingPlanId
    ? store.plans.find((p: any) => p.id === sub.pendingPlanId)
    : null;
  sub.pendingPlan = pendingRow ? { ...pendingRow, features: pendingRow.features ?? [] } : null;
  return sub;
}

describe('PaymentsService.schedulePlanChange', () => {
  it('schedules a downgrade at period end — no payment, no refund records', async () => {
    const { service, store } = makeService();
    const sub = await activateSubscription(service, store, 'growth');
    const periodEnd = sub.currentPeriodEnd;
    const attemptsBefore = store.attempts.size;
    const invoicesBefore = store.invoices.length;

    const res = await service.schedulePlanChange('user-1', 'biz-1', 'starter');

    expect(res).toMatchObject({
      planCode: 'starter',
      planName: 'Starter',
      effectiveAt: periodEnd,
      renewalAmount: 499,
      currency: 'ETB',
    });
    expect(sub.pendingPlanId).toBe('plan-starter');
    expect(sub.pendingPlanEffectiveAt).toEqual(periodEnd);
    expect(sub.planId).toBe('plan-growth'); // active plan untouched
    expect(sub.status).toBe('ACTIVE');
    // No charge, no credit, no new payment attempt or invoice.
    expect(store.attempts.size).toBe(attemptsBefore);
    expect(store.invoices).toHaveLength(invoicesBefore);
    const evt = store.history.find((h) => h.metadata?.change === 'downgrade_scheduled');
    expect(evt).toMatchObject({
      eventType: 'PLAN_CHANGED',
      fromPlanId: 'plan-growth',
      toPlanId: 'plan-starter',
      actorUserId: 'user-1',
    });
    expect(store.audits.some((a) => a.action === 'subscription.downgrade_scheduled')).toBe(true);
  });

  it('is idempotent for the same target and replaces a different one', async () => {
    const { service, store } = makeService();
    const sub = await activateSubscription(service, store, 'business');

    await service.schedulePlanChange('user-1', 'biz-1', 'growth');
    const again = await service.schedulePlanChange('user-1', 'biz-1', 'growth');
    expect(again?.planCode).toBe('growth');
    expect(store.history.filter((h) => h.metadata?.change === 'downgrade_scheduled')).toHaveLength(
      1,
    );

    const replaced = await service.schedulePlanChange('user-1', 'biz-1', 'starter');
    expect(replaced?.planCode).toBe('starter');
    expect(sub.pendingPlanId).toBe('plan-starter');
    expect(sub.pendingPlanEffectiveAt).toEqual(sub.currentPeriodEnd);
    expect(store.history.some((h) => h.metadata?.change === 'downgrade_modified')).toBe(true);
  });

  it('rejects upgrades, same plan, non-active subscriptions and pending cancellation', async () => {
    const { service, store } = makeService();
    const sub = await activateSubscription(service, store, 'growth');

    await expect(service.schedulePlanChange('user-1', 'biz-1', 'business')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.schedulePlanChange('user-1', 'biz-1', 'growth')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.schedulePlanChange('user-1', 'biz-1', 'nope')).rejects.toBeInstanceOf(
      BadRequestException,
    );

    sub.status = 'TRIALING';
    await expect(service.schedulePlanChange('user-1', 'biz-1', 'starter')).rejects.toBeInstanceOf(
      ConflictException,
    );
    sub.status = 'ACTIVE';
    sub.cancelAtPeriodEnd = true;
    await expect(service.schedulePlanChange('user-1', 'biz-1', 'starter')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(sub.pendingPlanId).toBeUndefined();
  });

  it('cancelPlanChange clears the pending change and records the event', async () => {
    const { service, store } = makeService();
    const sub = await activateSubscription(service, store, 'growth');
    await service.schedulePlanChange('user-1', 'biz-1', 'starter');
    sub.pendingPlan = store.plans.find((p: any) => p.id === 'plan-starter');

    const res = await service.cancelPlanChange('user-1', 'biz-1');
    expect(res).toEqual({ cancelled: true });
    expect(sub.pendingPlanId).toBeNull();
    expect(sub.pendingPlanEffectiveAt).toBeNull();
    expect(store.history.some((h) => h.metadata?.change === 'downgrade_cancelled')).toBe(true);
    expect(store.audits.some((a) => a.action === 'subscription.downgrade_cancelled')).toBe(true);

    await expect(service.cancelPlanChange('user-1', 'biz-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('overview exposes pendingPlanChange with the target renewal price', async () => {
    const { service, store } = makeService();
    const sub = await activateSubscription(service, store, 'growth');
    await service.schedulePlanChange('user-1', 'biz-1', 'starter');
    sub.pendingPlan = store.plans.find((p: any) => p.id === 'plan-starter');

    const res = await service.getSubscriptionOverview('user-1', 'biz-1');
    expect(res.pendingPlanChange).toMatchObject({
      planCode: 'starter',
      renewalAmount: 499,
      currency: 'ETB',
    });
    expect(res.pendingPlanChange!.effectiveAt).toEqual(sub.currentPeriodEnd);
  });
});

describe('PaymentsService.initialize — downgrade policy guards', () => {
  it('blocks paying for a lower plan while a paid period is running', async () => {
    const { service, store } = makeService();
    await activateSubscription(service, store, 'growth');
    const attemptsBefore = store.attempts.size;

    await expect(
      service.initialize('user-1', {
        businessId: 'biz-1',
        planCode: 'starter',
        billingCycle: 'MONTHLY',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(store.attempts.size).toBe(attemptsBefore); // no attempt created
  });

  it('blocks renewal of the current plan while a downgrade is pending', async () => {
    const { service, store, chapa } = makeService();
    const sub = await activateSubscription(service, store, 'growth');
    await service.schedulePlanChange('user-1', 'biz-1', 'starter');
    // Starter costs 499 — Chapa reports the merchant amount for that attempt.
    chapa.verify.mockImplementation(async () => ({
      status: 'success',
      amount: 499,
      currency: 'ETB',
      raw: {},
    }));

    await expect(
      service.initialize('user-1', {
        businessId: 'biz-1',
        planCode: 'growth',
        billingCycle: 'MONTHLY',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    // Paying the scheduled target early is allowed and completes the change.
    const res = await service.initialize('user-1', {
      businessId: 'biz-1',
      planCode: 'starter',
      billingCycle: 'MONTHLY',
    });
    expect(res.txRef).toMatch(/^tx-/);
    const txRef = res.txRef;
    await service.verify('user-1', { businessId: 'biz-1', txRef });
    expect(sub.planId).toBe('plan-starter');
    expect(sub.pendingPlanId).toBeNull();
    expect(sub.pendingPlanEffectiveAt).toBeNull();
  });
});
