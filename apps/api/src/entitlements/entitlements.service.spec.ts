/* eslint-disable @typescript-eslint/no-explicit-any -- Prisma mocks in unit tests */
import { ForbiddenException } from '@nestjs/common';
// Jest globals (jest.config.cjs).
import { EntitlementsService } from './entitlements.service';

/**
 * EntitlementsService unit tests — Prisma is mocked. Covers the
 * authoritative PLAN_CATALOG semantics: plan feature gating, subscription
 * statuses, trial expiry, and the active-branch quota with downgrade
 * preservation.
 */

const BUSINESS = 'biz-1';

function sub(overrides: Record<string, unknown> = {}) {
  return {
    id: 'sub-1',
    status: 'ACTIVE',
    trialEndsAt: null,
    plan: {
      id: 'plan-1',
      code: 'growth',
      name: 'Growth',
      status: 'ACTIVE',
      features: [
        { featureKey: 'pos', limitValue: null, isUnlimited: false, unit: null },
        { featureKey: 'catalog', limitValue: null, isUnlimited: false, unit: null },
        { featureKey: 'inventory', limitValue: null, isUnlimited: false, unit: null },
        { featureKey: 'purchasing', limitValue: null, isUnlimited: false, unit: null },
        { featureKey: 'reports', limitValue: null, isUnlimited: false, unit: null },
        { featureKey: 'multi_branch', limitValue: null, isUnlimited: false, unit: null },
        { featureKey: 'employees', limitValue: null, isUnlimited: false, unit: null },
        { featureKey: 'ai_insights', limitValue: null, isUnlimited: false, unit: null },
        { featureKey: 'branches', limitValue: 3, isUnlimited: false, unit: 'branches' },
      ],
    },
    ...overrides,
  };
}

function makePrisma(subscription: any, activeBranches = 0) {
  return {
    subscription: { findUnique: jest.fn(async () => subscription) },
    branch: { count: jest.fn(async () => activeBranches) },
  } as any;
}

function svc(prisma: any) {
  return new EntitlementsService(prisma);
}

describe('EntitlementsService.assertFeature', () => {
  it('allows a feature present in the plan', async () => {
    await expect(
      svc(makePrisma(sub())).assertFeature(BUSINESS, 'purchasing'),
    ).resolves.toBeUndefined();
  });

  it('denies a feature missing from the plan with plan_feature_missing', async () => {
    const starter = sub({
      plan: {
        ...sub().plan,
        code: 'starter',
        name: 'Starter',
        features: sub().plan.features.filter(
          (f: any) => !['purchasing', 'employees', 'multi_branch'].includes(f.featureKey),
        ),
      },
    });
    await expect(
      svc(makePrisma(starter)).assertFeature(BUSINESS, 'purchasing'),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'plan_feature_missing', plan: 'Starter' }),
    });
  });

  it('denies gated features when the business has no subscription', async () => {
    await expect(svc(makePrisma(null)).assertFeature(BUSINESS, 'employees')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'subscription_required' }),
    });
  });

  it.each(['SUSPENDED', 'CANCELLED', 'EXPIRED'])(
    'denies features when subscription is %s',
    async (status) => {
      await expect(
        svc(makePrisma(sub({ status }))).assertFeature(BUSINESS, 'purchasing'),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'subscription_inactive' }),
      });
    },
  );

  it('allows TRIALING while the trial is unexpired', async () => {
    const trialing = sub({
      status: 'TRIALING',
      trialEndsAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
    });
    await expect(
      svc(makePrisma(trialing)).assertFeature(BUSINESS, 'ai_insights'),
    ).resolves.toBeUndefined();
    await expect(
      svc(makePrisma(trialing)).assertFeature(BUSINESS, 'priority_support'),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'plan_feature_missing' }), // growth lacks priority_support but trial is valid
    });
  });

  it('denies TRIALING after trialEndsAt has passed', async () => {
    const expiredTrial = sub({
      status: 'TRIALING',
      trialEndsAt: new Date(Date.now() - 1000),
    });
    await expect(
      svc(makePrisma(expiredTrial)).assertFeature(BUSINESS, 'purchasing'),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'subscription_inactive' }),
    });
  });

  it('denies ai_insights on Starter (Growth and Business include it)', async () => {
    const starter = sub({
      plan: {
        ...sub().plan,
        code: 'starter',
        name: 'Starter',
        features: sub().plan.features.filter((f: any) => f.featureKey !== 'ai_insights'),
      },
    });
    await expect(
      svc(makePrisma(starter)).assertFeature(BUSINESS, 'ai_insights'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    // Growth includes ai_insights under the corrected entitlement map.
    await expect(
      svc(makePrisma(sub())).assertFeature(BUSINESS, 'ai_insights'),
    ).resolves.toBeUndefined();
  });
});

describe('EntitlementsService.assertBranchQuota', () => {
  it('allows creation below the plan limit', async () => {
    const prisma = makePrisma(sub(), 2);
    await expect(svc(prisma).assertBranchQuota(BUSINESS)).resolves.toBeUndefined();
  });

  it('denies creation at the plan limit (Growth = 3)', async () => {
    const prisma = makePrisma(sub(), 3);
    await expect(svc(prisma).assertBranchQuota(BUSINESS)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'plan_limit_exceeded', limit: 3, used: 3 }),
    });
  });

  it('denies at Starter limit (1)', async () => {
    const starter = sub({
      plan: {
        ...sub().plan,
        code: 'starter',
        name: 'Starter',
        features: sub().plan.features.map((f: any) =>
          f.featureKey === 'branches' ? { ...f, limitValue: 1 } : f,
        ),
      },
    });
    await expect(svc(makePrisma(starter, 1)).assertBranchQuota(BUSINESS)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'plan_limit_exceeded', limit: 1 }),
    });
  });

  it('does not enforce a quota when the business has no subscription', async () => {
    const prisma = makePrisma(null, 99);
    await expect(svc(prisma).assertBranchQuota(BUSINESS)).resolves.toBeUndefined();
    expect(prisma.branch.count).not.toHaveBeenCalled();
  });

  it('excludes the branch being reactivated from the count', async () => {
    const prisma = makePrisma(sub(), 2); // 2 OTHER active branches; reactivating a 3rd
    await expect(svc(prisma).assertBranchQuota(BUSINESS, 'branch-x')).resolves.toBeUndefined();
    expect(prisma.branch.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: { not: 'branch-x' } }),
      }),
    );
  });

  it('blocks reactivation when other active branches already fill the quota', async () => {
    const prisma = makePrisma(sub(), 3);
    await expect(svc(prisma).assertBranchQuota(BUSINESS, 'branch-x')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'plan_limit_exceeded' }),
    });
  });

  it('treats isUnlimited branches feature as no quota', async () => {
    const unlimited = sub({
      plan: {
        ...sub().plan,
        features: sub().plan.features.map((f: any) =>
          f.featureKey === 'branches' ? { ...f, isUnlimited: true, limitValue: null } : f,
        ),
      },
    });
    const prisma = makePrisma(unlimited, 50);
    await expect(svc(prisma).assertBranchQuota(BUSINESS)).resolves.toBeUndefined();
    expect(prisma.branch.count).not.toHaveBeenCalled();
  });
});
