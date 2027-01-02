/* eslint-disable @typescript-eslint/no-explicit-any -- Prisma mocks in unit tests */
import { SubscriptionLifecycleService } from './subscription-lifecycle.service';

/**
 * SubscriptionLifecycleService unit tests — Prisma is mocked; assertions
 * focus on transition rules, audit/history writes and idempotency under
 * repeated or concurrent runs.
 */

const NOW = new Date('2026-06-01T00:00:00Z');
const PAST = new Date('2026-05-01T00:00:00Z');
const FUTURE = new Date('2026-07-01T00:00:00Z');

function makePrisma() {
  const store = {
    subscriptions: [] as any[],
    attempts: [] as any[],
    history: [] as any[],
    audits: [] as any[],
  };

  const prisma: any = {
    subscription: {
      findMany: jest.fn(async ({ where }: any) => {
        // Return detached copies like Prisma does — the service relies on
        // the pre-transition status surviving the updateMany call.
        const copy = (s: any) => ({ ...s });
        if (where.pendingPlanId) {
          return store.subscriptions
            .filter(
              (s) =>
                s.status === 'ACTIVE' &&
                s.cancelAtPeriodEnd === false &&
                s.pendingPlanId &&
                s.pendingPlanEffectiveAt &&
                s.pendingPlanEffectiveAt <= where.pendingPlanEffectiveAt.lte &&
                s.currentPeriodEnd &&
                s.currentPeriodEnd <= where.currentPeriodEnd.lte,
            )
            .map(copy);
        }
        if (where.cancelAtPeriodEnd === true) {
          return store.subscriptions
            .filter(
              (s) =>
                s.cancelAtPeriodEnd === true &&
                s.currentPeriodEnd &&
                s.currentPeriodEnd <= where.currentPeriodEnd.lte &&
                where.status.in.includes(s.status),
            )
            .map(copy);
        }
        return store.subscriptions
          .filter(
            (s) =>
              s.status === 'TRIALING' &&
              s.cancelAtPeriodEnd === false &&
              s.trialEndsAt &&
              s.trialEndsAt <= where.trialEndsAt.lte,
          )
          .map(copy);
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const row = store.subscriptions.find((s) => s.id === where.id);
        if (!row || row.status !== where.status) return { count: 0 };
        if (where.pendingPlanId !== undefined && row.pendingPlanId !== where.pendingPlanId) {
          return { count: 0 };
        }
        Object.assign(row, data);
        return { count: 1 };
      }),
    },
    subscriptionHistory: {
      create: jest.fn(async ({ data }: any) => (store.history.push(data), data)),
    },
    auditEvent: {
      create: jest.fn(async ({ data }: any) => (store.audits.push(data), data)),
    },
    paymentAttempt: {
      findMany: jest.fn(async ({ where }: any) =>
        store.attempts.filter(
          (a) => a.status === 'PENDING' && a.expiresAt && a.expiresAt <= where.expiresAt.lte,
        ),
      ),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const row = store.attempts.find((a) => a.id === where.id);
        if (!row || row.status !== where.status) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      }),
    },
    $transaction: jest.fn(async (cb: any) => cb(prisma)),
  };
  return { prisma, store };
}

function makeService() {
  const { prisma, store } = makePrisma();
  const config = { get: jest.fn(() => undefined) };
  const notifications = {
    notify: jest.fn().mockResolvedValue(undefined),
    notifyBusinessManagers: jest.fn().mockResolvedValue(undefined),
  };
  const service = new SubscriptionLifecycleService(prisma, config as any, notifications as any);
  return { service, prisma, store };
}

function sub(overrides: Record<string, unknown> = {}) {
  return {
    id: `sub-${Math.random().toString(36).slice(2, 8)}`,
    businessId: 'biz-1',
    planId: 'plan-1',
    status: 'TRIALING',
    cancelAtPeriodEnd: false,
    trialEndsAt: PAST,
    currentPeriodEnd: PAST,
    pendingPlanId: null,
    pendingPlanEffectiveAt: null,
    ...overrides,
  };
}

describe('SubscriptionLifecycleService.processDueSubscriptions', () => {
  it('expires a TRIALING subscription past trialEndsAt with history + audit', async () => {
    const { service, store } = makeService();
    const s = sub();
    store.subscriptions.push(s);

    const res = await service.processDueSubscriptions(NOW);
    expect(res).toEqual({ cancelled: 0, expired: 1, attemptsExpired: 0, planChangesApplied: 0 });
    expect(s.status).toBe('EXPIRED');
    expect(store.history).toHaveLength(1);
    expect(store.history[0]).toMatchObject({
      businessId: 'biz-1',
      subscriptionId: s.id,
      eventType: 'EXPIRED',
      metadata: expect.objectContaining({ reason: 'trial_ended', fromStatus: 'TRIALING' }),
    });
    expect(store.audits[0]).toMatchObject({
      actorType: 'SYSTEM',
      action: 'subscription.expired',
      targetType: 'Subscription',
      targetId: s.id,
    });
  });

  it('is idempotent — a second run performs no writes', async () => {
    const { service, store, prisma } = makeService();
    store.subscriptions.push(sub());
    await service.processDueSubscriptions(NOW);
    const historyCount = store.history.length;
    const auditCount = store.audits.length;

    const res = await service.processDueSubscriptions(NOW);
    expect(res.expired).toBe(0);
    expect(store.history).toHaveLength(historyCount);
    expect(store.audits).toHaveLength(auditCount);
    expect(prisma.subscription.updateMany).toHaveBeenCalledTimes(1);
  });

  it('cancels an ACTIVE subscription at period end when cancelAtPeriodEnd is set', async () => {
    const { service, store } = makeService();
    const s = sub({ status: 'ACTIVE', cancelAtPeriodEnd: true, trialEndsAt: null });
    store.subscriptions.push(s);

    const res = await service.processDueSubscriptions(NOW);
    expect(res.cancelled).toBe(1);
    expect(s.status).toBe('CANCELLED');
    expect(store.history[0]).toMatchObject({
      eventType: 'CANCELLED',
      metadata: expect.objectContaining({ reason: 'cancel_at_period_end', fromStatus: 'ACTIVE' }),
    });
  });

  it('cancels a TRIALING subscription scheduled for cancellation instead of expiring it', async () => {
    const { service, store } = makeService();
    const s = sub({ cancelAtPeriodEnd: true });
    store.subscriptions.push(s);

    const res = await service.processDueSubscriptions(NOW);
    expect(res).toEqual({ cancelled: 1, expired: 0, attemptsExpired: 0, planChangesApplied: 0 });
    expect(s.status).toBe('CANCELLED');
  });

  it('keeps access until period end — future currentPeriodEnd is untouched', async () => {
    const { service, store } = makeService();
    const s = sub({ status: 'ACTIVE', cancelAtPeriodEnd: true, currentPeriodEnd: FUTURE });
    store.subscriptions.push(sub({ status: 'TRIALING', trialEndsAt: FUTURE }));
    store.subscriptions.push(s);

    const res = await service.processDueSubscriptions(NOW);
    expect(res).toEqual({ cancelled: 0, expired: 0, attemptsExpired: 0, planChangesApplied: 0 });
    expect(s.status).toBe('ACTIVE');
    expect(store.history).toHaveLength(0);
  });

  it('never touches PAST_DUE — no approved grace-period policy exists', async () => {
    const { service, store } = makeService();
    store.subscriptions.push(
      sub({ status: 'PAST_DUE', cancelAtPeriodEnd: false, trialEndsAt: null }),
    );
    const res = await service.processDueSubscriptions(NOW);
    expect(res.expired).toBe(0);
    expect(store.subscriptions[0]!.status).toBe('PAST_DUE');
    expect(store.history).toHaveLength(0);
  });

  it('does not write history when a concurrent worker already transitioned the row', async () => {
    const { service, store, prisma } = makeService();
    const s = sub();
    store.subscriptions.push(s);
    // Simulate another instance winning the race: status already moved.
    prisma.subscription.updateMany.mockImplementationOnce(async () => ({ count: 0 }));

    const res = await service.processDueSubscriptions(NOW);
    expect(res.expired).toBe(0);
    expect(store.history).toHaveLength(0);
    expect(store.audits).toHaveLength(0);
  });

  it('expires stale PENDING payment attempts', async () => {
    const { service, store } = makeService();
    store.attempts.push(
      { id: 'att-1', status: 'PENDING', expiresAt: PAST },
      { id: 'att-2', status: 'PENDING', expiresAt: FUTURE },
      { id: 'att-3', status: 'SUCCESS', expiresAt: PAST },
    );
    const res = await service.processDueSubscriptions(NOW);
    expect(res.attemptsExpired).toBe(1);
    expect(store.attempts[0]).toMatchObject({ status: 'EXPIRED' });
    expect(store.attempts[1]!.status).toBe('PENDING');
    expect(store.attempts[2]!.status).toBe('SUCCESS');
  });

  it('applies a scheduled downgrade at period end and clears pending fields', async () => {
    const { service, store } = makeService();
    const s = sub({
      status: 'ACTIVE',
      trialEndsAt: null,
      pendingPlanId: 'plan-starter',
      pendingPlanEffectiveAt: PAST,
      currentPeriodEnd: PAST,
    });
    store.subscriptions.push(s);

    const res = await service.processDueSubscriptions(NOW);
    expect(res.planChangesApplied).toBe(1);
    expect(s.planId).toBe('plan-starter');
    expect(s.pendingPlanId).toBeNull();
    expect(s.pendingPlanEffectiveAt).toBeNull();
    expect(s.status).toBe('ACTIVE'); // period end unchanged — manual renewal model
    expect(store.history[0]).toMatchObject({
      eventType: 'PLAN_CHANGED',
      fromPlanId: 'plan-1',
      toPlanId: 'plan-starter',
      metadata: expect.objectContaining({ reason: 'scheduled_downgrade_applied' }),
    });
    expect(store.audits[0]).toMatchObject({
      actorType: 'SYSTEM',
      action: 'subscription.plan_changed',
    });
  });

  it('does not apply a pending downgrade before its effective date', async () => {
    const { service, store } = makeService();
    const s = sub({
      status: 'ACTIVE',
      trialEndsAt: null,
      pendingPlanId: 'plan-starter',
      pendingPlanEffectiveAt: FUTURE,
      currentPeriodEnd: FUTURE,
    });
    store.subscriptions.push(s);

    const res = await service.processDueSubscriptions(NOW);
    expect(res.planChangesApplied).toBe(0);
    expect(s.planId).toBe('plan-1');
    expect(s.pendingPlanId).toBe('plan-starter');
    expect(store.history).toHaveLength(0);
  });

  it('scheduled cancellation wins over a pending downgrade at period end', async () => {
    const { service, store } = makeService();
    const s = sub({
      status: 'ACTIVE',
      trialEndsAt: null,
      cancelAtPeriodEnd: true,
      pendingPlanId: 'plan-starter',
      pendingPlanEffectiveAt: PAST,
      currentPeriodEnd: PAST,
    });
    store.subscriptions.push(s);

    const res = await service.processDueSubscriptions(NOW);
    expect(res.cancelled).toBe(1);
    expect(res.planChangesApplied).toBe(0);
    expect(s.status).toBe('CANCELLED');
    expect(s.planId).toBe('plan-1'); // plan untouched — subscription ends
    expect(s.pendingPlanId).toBeNull(); // stale pending change cleared
  });

  it('applies the downgrade when the effective date equals the sweep time exactly', async () => {
    const { service, store } = makeService();
    const s = sub({
      status: 'ACTIVE',
      trialEndsAt: null,
      pendingPlanId: 'plan-starter',
      pendingPlanEffectiveAt: NOW, // boundary: lte includes equality
      currentPeriodEnd: NOW,
    });
    store.subscriptions.push(s);

    const res = await service.processDueSubscriptions(NOW);
    expect(res.planChangesApplied).toBe(1);
    expect(s.planId).toBe('plan-starter');
  });

  it('downgrade application is idempotent — a second run performs no writes', async () => {
    const { service, store } = makeService();
    store.subscriptions.push(
      sub({
        status: 'ACTIVE',
        trialEndsAt: null,
        pendingPlanId: 'plan-starter',
        pendingPlanEffectiveAt: PAST,
        currentPeriodEnd: PAST,
      }),
    );
    await service.processDueSubscriptions(NOW);
    const historyCount = store.history.length;

    const res = await service.processDueSubscriptions(NOW);
    expect(res.planChangesApplied).toBe(0);
    expect(store.history).toHaveLength(historyCount);
  });
});
