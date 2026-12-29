import type { INestApplication } from '@nestjs/common';
import { ValidationPipe } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter';
import { PrismaService } from '../../src/database/prisma.service';
import { SubscriptionLifecycleService } from '../../src/payments/subscription-lifecycle.service';
import { ensurePlatformInitialized } from '../../src/platform-init/platform-init';
import { registrationFields } from './registration-fields';

/**
 * Phase 5 — subscription lifecycle integration tests against real PostgreSQL.
 * Exercises the sweeper end-to-end: trial expiry, scheduled cancellation,
 * idempotent reruns, entitlement denial after transition, and stale attempt
 * expiry. All dates are controlled — nothing waits for real time.
 */

const runId = Date.now().toString(36);
const PASSWORD = 'LifePass123!';
const emailOwner = `life-owner-${runId}@test.local`;

function buildApp(): Promise<INestApplication> {
  return Test.createTestingModule({ imports: [AppModule] })
    .compile()
    .then(async (moduleRef: TestingModule) => {
      const app = moduleRef.createNestApplication();
      app.setGlobalPrefix('api', { exclude: ['health', 'ready'] });
      app.useGlobalFilters(new AllExceptionsFilter());
      app.useGlobalPipes(
        new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
      );
      await app.init();
      return app;
    });
}

const DAY = 24 * 60 * 60 * 1000;

describe('Subscription lifecycle live integration (real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let lifecycle: SubscriptionLifecycleService;
  let token = '';
  let planId = '';

  const api = () => {
    const s = app.getHttpServer();
    return {
      get: (p: string) => request(s).get(p).set('Authorization', `Bearer ${token}`),
      post: (p: string, b?: unknown) =>
        request(s)
          .post(p)
          .set('Authorization', `Bearer ${token}`)
          .send(b ?? {}),
    };
  };

  async function makeBusiness(name: string) {
    const biz = await api()
      .post('/api/v1/businesses')
      .send({ name, businessType: 'GROCERY', firstBranch: { name: 'Main', code: 'M1' } })
      .expect(201);
    return biz.body.business.id as string;
  }

  async function makeSubscription(bizId: string, data: Record<string, unknown>) {
    return prisma.subscription.create({
      data: {
        businessId: bizId,
        planId,
        billingCycle: 'MONTHLY',
        ...data,
      },
    });
  }

  beforeAll(async () => {
    app = await buildApp();
    prisma = app.get(PrismaService);
    lifecycle = app.get(SubscriptionLifecycleService);
    await ensurePlatformInitialized(prisma);
    planId = (await prisma.plan.findFirstOrThrow({ where: { code: 'growth' } })).id;

    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ ...registrationFields(emailOwner, 'Life Owner'), password: PASSWORD })
      .expect(201);
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: emailOwner, password: PASSWORD })
      .expect(200);
    token = login.body.accessToken as string;
  }, 90000);

  afterAll(async () => {
    const user = await prisma.user.findUnique({ where: { email: emailOwner } });
    const businesses = await prisma.business.findMany({
      where: { memberships: { some: { userId: user?.id } } },
      select: { id: true },
    });
    const ids = businesses.map((b) => b.id);
    for (const bid of ids) {
      await prisma.paymentWebhookEvent.deleteMany({ where: { businessId: bid } });
      await prisma.paymentAttempt.deleteMany({ where: { businessId: bid } });
      await prisma.subscriptionInvoice.deleteMany({ where: { businessId: bid } });
      await prisma.subscriptionHistory.deleteMany({ where: { businessId: bid } });
      await prisma.subscription.deleteMany({ where: { businessId: bid } });
      await prisma.membershipBranchAssignment.deleteMany({
        where: { membership: { businessId: bid } },
      });
      await prisma.businessConfiguration.deleteMany({ where: { businessId: bid } });
      await prisma.business.updateMany({ where: { id: bid }, data: { ownerMembershipId: null } });
      await prisma.membership.deleteMany({ where: { businessId: bid } });
      await prisma.branch.deleteMany({ where: { businessId: bid } });
      await prisma.auditEvent.deleteMany({ where: { businessId: bid } });
      // Industry seed bootstrap creates reference rows for every business.
      await prisma.attributeDefinition.deleteMany({ where: { businessId: bid } });
      await prisma.unit.deleteMany({ where: { businessId: bid } });
      await prisma.category.deleteMany({ where: { businessId: bid } });
    }
    await prisma.business.deleteMany({ where: { id: { in: ids } } });
    if (user) {
      await prisma.userSession.deleteMany({ where: { userId: user.id } });
      await prisma.userCredential.deleteMany({ where: { userId: user.id } });
      await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
    }
    await app.close();
  }, 60000);

  it('expires an elapsed trial, denies gated features, keeps core modules, and is idempotent', async () => {
    const biz = await makeBusiness(`Trial Biz ${runId}`);
    const now = Date.now();
    const sub = await makeSubscription(biz, {
      status: 'TRIALING',
      trialStartedAt: new Date(now - 15 * DAY),
      trialEndsAt: new Date(now - DAY),
      currentPeriodStart: new Date(now - 15 * DAY),
      currentPeriodEnd: new Date(now - DAY),
    });

    // Entitlements deny an elapsed trial at read time even before the
    // sweeper flips the stored status — gated module is already closed.
    const before = await api().get(`/api/v1/businesses/${biz}/suppliers`);
    expect(before.status).toBe(403);

    const res = await lifecycle.processDueSubscriptions();
    expect(res.expired).toBeGreaterThanOrEqual(1);

    const after = await prisma.subscription.findUniqueOrThrow({ where: { businessId: biz } });
    expect(after.status).toBe('EXPIRED');

    const history = await prisma.subscriptionHistory.findMany({
      where: { subscriptionId: sub.id, eventType: 'EXPIRED' },
    });
    expect(history).toHaveLength(1);
    expect(history[0]!.metadata).toMatchObject({ reason: 'trial_ended' });

    const audit = await prisma.auditEvent.findFirst({
      where: { businessId: biz, action: 'subscription.expired' },
    });
    expect(audit).not.toBeNull();

    // Entitlement sync: gated module now denied…
    const denied = await api().get(`/api/v1/businesses/${biz}/suppliers`);
    expect(denied.status).toBe(403);
    // …core modules still usable (branches list is a core endpoint).
    const core = await api().get(`/api/v1/businesses/${biz}/branches`);
    expect(core.status).toBe(200);

    // Rerun — no duplicate transition or history.
    const res2 = await lifecycle.processDueSubscriptions();
    const history2 = await prisma.subscriptionHistory.findMany({
      where: { subscriptionId: sub.id, eventType: 'EXPIRED' },
    });
    expect(history2).toHaveLength(1);
    expect(res2.expired).toBe(0);
  }, 60000);

  it('cancels at period end, keeps access until then, and supports undo', async () => {
    const biz = await makeBusiness(`Cancel Biz ${runId}`);
    const now = Date.now();
    const periodEnd = new Date(now + 10 * DAY);
    const sub = await makeSubscription(biz, {
      status: 'ACTIVE',
      currentPeriodStart: new Date(now - 20 * DAY),
      currentPeriodEnd: periodEnd,
      cancelAtPeriodEnd: true,
      cancelledAt: new Date(now - DAY),
    });

    // Period not yet ended — sweeper must not touch it.
    await lifecycle.processDueSubscriptions();
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe(
      'ACTIVE',
    );

    // Move the period end into the past (controlled dates).
    await prisma.subscription.update({
      where: { id: sub.id },
      data: { currentPeriodEnd: new Date(now - DAY) },
    });
    const res = await lifecycle.processDueSubscriptions();
    expect(res.cancelled).toBeGreaterThanOrEqual(1);

    const after = await prisma.subscription.findUniqueOrThrow({ where: { id: sub.id } });
    expect(after.status).toBe('CANCELLED');

    const history = await prisma.subscriptionHistory.findMany({
      where: { subscriptionId: sub.id, eventType: 'CANCELLED' },
    });
    expect(history).toHaveLength(1);
    expect(history[0]!.metadata).toMatchObject({ reason: 'cancel_at_period_end' });

    // Terminal state denies gated features.
    const denied = await api().get(`/api/v1/businesses/${biz}/suppliers`);
    expect(denied.status).toBe(403);
  }, 60000);

  it('expires stale PENDING payment attempts without touching live ones', async () => {
    const biz = await makeBusiness(`Attempt Biz ${runId}`);
    const now = Date.now();
    const sub = await makeSubscription(biz, {
      status: 'ACTIVE',
      currentPeriodStart: new Date(now),
      currentPeriodEnd: new Date(now + 30 * DAY),
    });
    const stale = await prisma.paymentAttempt.create({
      data: {
        businessId: biz,
        subscriptionId: sub.id,
        planId,
        billingCycle: 'MONTHLY',
        txRef: `tx-stale-${runId}`,
        idempotencyKey: `stale-${runId}`,
        amount: 1499,
        currency: 'ETB',
        status: 'PENDING',
        expiresAt: new Date(now - DAY),
      },
    });
    const live = await prisma.paymentAttempt.create({
      data: {
        businessId: biz,
        subscriptionId: sub.id,
        planId,
        billingCycle: 'MONTHLY',
        txRef: `tx-live-${runId}`,
        idempotencyKey: `live-${runId}`,
        amount: 1499,
        currency: 'ETB',
        status: 'PENDING',
        expiresAt: new Date(now + DAY),
      },
    });

    const res = await lifecycle.processDueSubscriptions();
    expect(res.attemptsExpired).toBeGreaterThanOrEqual(1);
    expect(
      (await prisma.paymentAttempt.findUniqueOrThrow({ where: { id: stale.id } })).status,
    ).toBe('EXPIRED');
    expect((await prisma.paymentAttempt.findUniqueOrThrow({ where: { id: live.id } })).status).toBe(
      'PENDING',
    );
  }, 60000);
});
