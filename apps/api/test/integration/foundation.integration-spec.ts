import type { INestApplication } from '@nestjs/common';
import { ValidationPipe } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter';
import { PrismaService } from '../../src/database/prisma.service';
import { ensurePlatformInitialized } from '../../src/platform-init/platform-init';
import { registrationClientIp, registrationFields } from './registration-fields';

/**
 * LIVE foundation integration tests — real AppModule, real PrismaService,
 * real PostgreSQL database (DATABASE_URL must point at the dedicated test
 * database, e.g. adaptive_retail_test). No provider mocks.
 *
 * Covers: register → login → business creation → owner membership/role →
 * first branch → BusinessConfiguration → business list → context →
 * refresh rotation + reuse rejection → logout revocation → tenant and
 * membership isolation → input hardening.
 */

const runId = Date.now().toString(36);
const emailA = `foundation-a-${runId}@test.local`;
const emailB = `foundation-b-${runId}@test.local`;
const emailManager = `foundation-mgr-${runId}@test.local`;
const emailCashier = `foundation-cash-${runId}@test.local`;
const emailNobody = `foundation-none-${runId}@test.local`;
const PASSWORD = 'FoundationPass123!';

function buildApp(): Promise<INestApplication> {
  return Test.createTestingModule({ imports: [AppModule] })
    .compile()
    .then(async (moduleRef: TestingModule) => {
      const app = moduleRef.createNestApplication();
      app.getHttpAdapter().getInstance().set('trust proxy', true);
      app.setGlobalPrefix('api', { exclude: ['health', 'ready'] });
      app.useGlobalFilters(new AllExceptionsFilter());
      app.useGlobalPipes(
        new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
      );
      await app.init();
      return app;
    });
}

/** Extract the arp_rt cookie value from a supertest response. */
function refreshCookieFrom(res: request.Response): string | undefined {
  const raw = res.headers['set-cookie'];
  const cookies = Array.isArray(raw) ? raw : raw ? [raw] : [];
  for (const c of cookies) {
    const match = /^arp_rt=([^;]*)/.exec(c);
    if (match) return match[1];
  }
  return undefined;
}

describe('Foundation live integration (real DB)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  let accessTokenA = '';
  let refreshTokenA = '';
  let businessIdA = '';
  let branchIdA = '';
  let membershipIdA = '';
  let accessTokenB = '';
  let businessIdB = '';
  let membershipIdB = '';

  beforeAll(async () => {
    app = await buildApp();
    prisma = app.get(PrismaService);
    await ensurePlatformInitialized(prisma);
  }, 120000);

  afterAll(async () => {
    // Remove only the records this suite created (test DB hygiene).
    const emails = [emailA, emailB, emailManager, emailCashier, emailNobody];
    const users = await prisma.user.findMany({
      where: { email: { in: emails } },
      select: { id: true },
    });
    const userIds = users.map((u) => u.id);
    const businesses = await prisma.business.findMany({
      where: { memberships: { some: { userId: { in: userIds } } } },
      select: { id: true },
    });
    const businessIds = businesses.map((b) => b.id);
    await prisma.membershipBranchAssignment.deleteMany({
      where: { membership: { businessId: { in: businessIds } } },
    });
    await prisma.businessConfiguration.deleteMany({ where: { businessId: { in: businessIds } } });
    await prisma.branch.deleteMany({ where: { businessId: { in: businessIds } } });
    // Break the circular ownerMembership FK before deleting memberships.
    await prisma.business.updateMany({
      where: { id: { in: businessIds } },
      data: { ownerMembershipId: null },
    });
    await prisma.membership.deleteMany({ where: { businessId: { in: businessIds } } });
    // Industry seed bootstrap creates reference rows for every business.
    await prisma.attributeDefinition.deleteMany({
      where: { businessId: { in: businessIds } },
    });
    await prisma.unit.deleteMany({ where: { businessId: { in: businessIds } } });
    await prisma.category.deleteMany({ where: { businessId: { in: businessIds } } });
    // Subscription rows Restrict business deletion — remove dependents first.
    await prisma.paymentAttempt.deleteMany({ where: { businessId: { in: businessIds } } });
    await prisma.subscriptionInvoice.deleteMany({ where: { businessId: { in: businessIds } } });
    await prisma.subscriptionHistory.deleteMany({ where: { businessId: { in: businessIds } } });
    await prisma.subscription.deleteMany({ where: { businessId: { in: businessIds } } });
    await prisma.business.deleteMany({ where: { id: { in: businessIds } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userCredential.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  // ------------------------------------------------------------------ auth
  it('registers user A (201) and rejects duplicate email (409)', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', registrationClientIp(emailA))
      .send({ ...registrationFields(emailA, 'Foundation A'), password: PASSWORD })
      .expect(201);
    expect(res.body.user ?? res.body).toBeTruthy();

    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', registrationClientIp(emailA))
      .send({ ...registrationFields(emailA, 'Dup'), password: PASSWORD })
      .expect(409);
  });

  it('logs in: 200, accessToken in body, NO refreshToken in body, httpOnly cookie set', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: emailA, password: PASSWORD })
      .expect(200);

    expect(typeof res.body.accessToken).toBe('string');
    expect(res.body.refreshToken).toBeUndefined();
    expect(typeof res.body.expiresIn).toBe('number');

    refreshTokenA = refreshCookieFrom(res) ?? '';
    expect(refreshTokenA.length).toBeGreaterThan(20);

    const cookieHeader = String(res.headers['set-cookie']);
    expect(cookieHeader).toContain('HttpOnly');
    expect(cookieHeader).toContain('SameSite=None');

    accessTokenA = res.body.accessToken;
    expect(accessTokenA.length).toBeGreaterThan(20);
  });

  it('rejects bad credentials with generic 401', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: emailA, password: 'WrongPassword999!' })
      .expect(401);
  });

  // ------------------------------------------------------------- business
  it('creates a business with owner membership, OWNER role, branch and configuration', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/businesses')
      .set('Authorization', `Bearer ${accessTokenA}`)
      .send({
        name: `Foundation Mart ${runId}`,
        businessType: 'GROCERY',
        currency: 'ETB',
        timezone: 'Africa/Addis_Ababa',
        firstBranch: { name: 'Main Branch', code: 'MAIN' },
      })
      .expect(201);

    expect(res.body.business.businessType).toBe('GROCERY');
    expect(res.body.membership.role).toBe('OWNER');
    expect(res.body.branch.code).toBe('MAIN');

    businessIdA = res.body.business.id;
    branchIdA = res.body.branch.id;
    membershipIdA = res.body.membership.id;

    // Plan enforcement: branch quotas require a subscription — this suite
    // creates 4 branches, so grant the Business plan (limit 10).
    const businessPlan = await prisma.plan.findFirst({ where: { code: 'business' } });
    await prisma.subscription.create({
      data: {
        businessId: businessIdA,
        planId: businessPlan!.id,
        status: 'ACTIVE',
        billingCycle: 'MONTHLY',
      },
    });

    // Database-level verification — not just the response shape.
    const business = await prisma.business.findUnique({ where: { id: businessIdA } });
    expect(business?.type).toBe('GROCERY');
    expect(business?.defaultCurrency).toBe('ETB');
    expect(business?.ownerMembershipId).toBe(membershipIdA);

    const membership = await prisma.membership.findUnique({
      where: { id: membershipIdA },
      include: { role: true },
    });
    expect(membership?.isOwner).toBe(true);
    expect(membership?.status).toBe('ACTIVE');
    expect(membership?.role.code).toBe('OWNER');
    expect(membership?.role.businessId).toBeNull(); // system role

    const branch = await prisma.branch.findUnique({ where: { id: branchIdA } });
    expect(branch?.businessId).toBe(businessIdA);
    expect(branch?.code).toBe('MAIN');
    expect(branch?.isActive).toBe(true);

    const config = await prisma.businessConfiguration.findUnique({
      where: { businessId: businessIdA },
    });
    expect(config?.businessType).toBe('GROCERY');
    expect(config?.currency).toBe('ETB');
  });

  it('rejects invalid businessType and client-supplied role/permission fields', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/businesses')
      .set('Authorization', `Bearer ${accessTokenA}`)
      .send({
        name: 'Bad Type Biz',
        businessType: 'grocery', // lowercase must fail enum validation
        firstBranch: { name: 'Main', code: 'MAIN' },
      })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/businesses')
      .set('Authorization', `Bearer ${accessTokenA}`)
      .send({
        name: 'Privilege Biz',
        businessType: 'GROCERY',
        firstBranch: { name: 'Main', code: 'MAIN' },
        role: 'OWNER',
        permissions: ['*'],
        isOwner: true,
      })
      .expect(400); // forbidNonWhitelisted
  });

  it('lists the user businesses and loads business context with OWNER permissions', async () => {
    const list = await request(app.getHttpServer())
      .get('/api/v1/me/businesses')
      .set('Authorization', `Bearer ${accessTokenA}`)
      .expect(200);

    const entry = (Array.isArray(list.body) ? list.body : list.body.data).find(
      (b: { businessId: string }) => b.businessId === businessIdA,
    );
    expect(entry).toBeTruthy();
    expect(entry.role).toBe('OWNER');
    expect(entry.branchAccess).toBe('all');

    const ctx = await request(app.getHttpServer())
      .get(`/api/v1/businesses/${businessIdA}/context`)
      .set('Authorization', `Bearer ${accessTokenA}`)
      .expect(200);

    const body = ctx.body.data ?? ctx.body;
    expect(body.membership.roleCode).toBe('OWNER');
    expect(body.membership.isOwner).toBe(true);
    expect(body.business.type).toBe('GROCERY');
    expect(body.branches.map((b: { id: string }) => b.id)).toContain(branchIdA);
    expect(Array.isArray(body.permissions)).toBe(true);
    expect(body.permissions.length).toBeGreaterThan(0);
  });

  // --------------------------------------------------------------- session
  it('refreshes via cookie: rotates token, sets new cookie, strips body token', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', `arp_rt=${refreshTokenA}`)
      .expect(200);

    expect(typeof res.body.accessToken).toBe('string');
    expect(res.body.refreshToken).toBeUndefined();
    const newCookie = refreshCookieFrom(res);
    expect(newCookie).toBeTruthy();
    expect(newCookie).not.toBe(refreshTokenA);
  });

  it('rejects reuse of the rotated refresh token (reuse detection → 401)', async () => {
    // refreshTokenA was rotated in the previous test — replaying it must fail.
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', `arp_rt=${refreshTokenA}`)
      .expect(401);
  });

  it('logs out: revokes the session so refresh fails afterwards', async () => {
    // Fresh login to get a valid current refresh token.
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: emailA, password: PASSWORD })
      .expect(200);
    const currentRt = refreshCookieFrom(login) ?? '';
    const token = login.body.accessToken as string;

    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${token}`)
      .set('Cookie', `arp_rt=${currentRt}`)
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', `arp_rt=${currentRt}`)
      .expect(401);
  });

  // ------------------------------------------------------- isolation (2 users)
  it('user B registers, logs in and creates an independent business', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', registrationClientIp(emailB))
      .send({ ...registrationFields(emailB, 'Foundation B'), password: PASSWORD })
      .expect(201);

    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: emailB, password: PASSWORD })
      .expect(200);
    accessTokenB = login.body.accessToken;

    const res = await request(app.getHttpServer())
      .post('/api/v1/businesses')
      .set('Authorization', `Bearer ${accessTokenB}`)
      .send({
        name: `Second Biz ${runId}`,
        businessType: 'PHARMACY',
        firstBranch: { name: 'Branch One', code: 'B1' },
      })
      .expect(201);

    businessIdB = res.body.business.id;
    membershipIdB = res.body.membership.id;
    expect(businessIdB).not.toBe(businessIdA);

    const bList = await request(app.getHttpServer())
      .get('/api/v1/me/businesses')
      .set('Authorization', `Bearer ${accessTokenB}`)
      .expect(200);
    const ids = (Array.isArray(bList.body) ? bList.body : bList.body.data).map(
      (b: { businessId: string }) => b.businessId,
    );
    expect(ids).toContain(businessIdB);
    expect(ids).not.toContain(businessIdA);
  });

  it('user B cannot read user A business context (tenant isolation)', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/businesses/${businessIdA}/context`)
      .set('Authorization', `Bearer ${accessTokenB}`);
    expect([403, 404]).toContain(res.status);
  });

  it('user A cannot read user B branches listing (tenant isolation)', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/businesses/${businessIdB}/branches`)
      .set('Authorization', `Bearer ${accessTokenA}`);
    expect([403, 404]).toContain(res.status);
  });

  it('unauthenticated requests are rejected', async () => {
    await request(app.getHttpServer()).get('/api/v1/me/businesses').expect(401);
    await request(app.getHttpServer()).get(`/api/v1/businesses/${businessIdA}/context`).expect(401);
    await request(app.getHttpServer()).post('/api/v1/businesses').send({}).expect(401);
  });

  it('revoked/suspended membership loses access to business context', async () => {
    await prisma.membership.update({
      where: { id: membershipIdB },
      data: { status: 'SUSPENDED' },
    });

    const res = await request(app.getHttpServer())
      .get(`/api/v1/businesses/${businessIdB}/context`)
      .set('Authorization', `Bearer ${accessTokenB}`);
    expect([401, 403, 404]).toContain(res.status);

    const list = await request(app.getHttpServer())
      .get('/api/v1/me/businesses')
      .set('Authorization', `Bearer ${accessTokenB}`)
      .expect(200);
    const ids = (Array.isArray(list.body) ? list.body : list.body.data).map(
      (b: { businessId: string }) => b.businessId,
    );
    expect(ids).not.toContain(businessIdB);
  });

  // ------------------------------------------------------- CSRF / Origin
  it('OriginGuard rejects foreign-origin mutations and allows trusted origins', async () => {
    const bizName = `Origin Guard Biz ${runId}`;
    const payload = {
      name: bizName,
      businessType: 'COSMETICS',
      firstBranch: { name: 'Main', code: 'OG' },
    };

    // Foreign Origin on a cookie-capable state-changing request → 403,
    // and critically the handler must never run (no DB mutation).
    const rejected = await request(app.getHttpServer())
      .post('/api/v1/businesses')
      .set('Authorization', `Bearer ${accessTokenA}`)
      .set('Origin', 'https://evil.com')
      .send(payload);
    expect(rejected.status).toBe(403);

    const leaked = await prisma.business.findFirst({ where: { name: bizName } });
    expect(leaked).toBeNull();

    // Same request from a configured trusted origin (CORS_ORIGINS includes
    // http://localhost:5175) → succeeds.
    const trusted = await request(app.getHttpServer())
      .post('/api/v1/businesses')
      .set('Authorization', `Bearer ${accessTokenA}`)
      .set('Origin', 'http://localhost:5175')
      .send(payload);
    expect(trusted.status).toBe(201);

    const created = await prisma.business.findFirst({ where: { name: bizName } });
    expect(created).not.toBeNull();

    // Safe methods are unaffected by the guard even with a foreign Origin.
    await request(app.getHttpServer())
      .get(`/api/v1/businesses/${businessIdA}/context`)
      .set('Authorization', `Bearer ${accessTokenA}`)
      .set('Origin', 'https://evil.com')
      .expect(200);
  });

  // -------------------- admin authorization: branches & business status ----
  describe('admin authorization: branch creation, branch status, business status', () => {
    let tokenManager = '';
    let tokenCashier = '';
    let tokenNobody = '';
    let userIdManager = '';
    let userIdCashier = '';
    let membershipManagerId = '';
    let membershipCashierId = '';
    let branchIdA2 = '';

    async function registerAndLogin(email: string, name: string): Promise<string> {
      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .set('X-Forwarded-For', registrationClientIp(email))
        .send({ ...registrationFields(email, name), password: PASSWORD })
        .expect(201);
      const login = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password: PASSWORD })
        .expect(200);
      return login.body.accessToken as string;
    }

    async function addMembership(userId: string, roleCode: string): Promise<string> {
      const role = await prisma.role.findFirstOrThrow({
        where: { code: roleCode, businessId: null },
      });
      const membership = await prisma.membership.create({
        data: {
          id: randomUUID(),
          businessId: businessIdA,
          userId,
          roleId: role.id,
          status: 'ACTIVE',
          isOwner: false,
          joinedAt: new Date(),
        },
      });
      return membership.id;
    }

    function patchBranchStatus(token: string, branchId: string, isActive: boolean) {
      return request(app.getHttpServer())
        .patch(`/api/v1/businesses/branches/${branchId}/status`)
        .set('Authorization', `Bearer ${token}`)
        .send({ isActive });
    }

    function postBranch(token: string, code: string) {
      return request(app.getHttpServer())
        .post(`/api/v1/businesses/${businessIdA}/branches`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: `Branch ${code}`, code });
    }

    function patchBusinessStatus(token: string, status: string) {
      return request(app.getHttpServer())
        .patch(`/api/v1/businesses/${businessIdA}/status`)
        .set('Authorization', `Bearer ${token}`)
        .send({ status });
    }

    async function branchIsActive(branchId: string): Promise<boolean> {
      return (await prisma.branch.findUniqueOrThrow({ where: { id: branchId } })).isActive;
    }

    beforeAll(async () => {
      tokenManager = await registerAndLogin(emailManager, 'Manager User');
      tokenCashier = await registerAndLogin(emailCashier, 'Cashier User');
      tokenNobody = await registerAndLogin(emailNobody, 'No Membership User');

      userIdManager = (await prisma.user.findUniqueOrThrow({ where: { email: emailManager } })).id;
      userIdCashier = (await prisma.user.findUniqueOrThrow({ where: { email: emailCashier } })).id;

      membershipManagerId = await addMembership(userIdManager, 'MANAGER');
      membershipCashierId = await addMembership(userIdCashier, 'CASHIER');

      // Second branch in business A, created by the OWNER.
      const res = await request(app.getHttpServer())
        .post(`/api/v1/businesses/${businessIdA}/branches`)
        .set('Authorization', `Bearer ${accessTokenA}`)
        .send({ name: 'Second Branch', code: 'B2' })
        .expect(201);
      branchIdA2 = res.body.id;
    }, 60000);

    // ---------------------------------------------------------- OWNER
    it('OWNER can deactivate and reactivate a branch', async () => {
      await patchBranchStatus(accessTokenA, branchIdA, false).expect(200);
      expect(await branchIsActive(branchIdA)).toBe(false);

      // Reactivation must work even though the branch is inactive — the
      // admin check must not require the branch to be active.
      await patchBranchStatus(accessTokenA, branchIdA, true).expect(200);
      expect(await branchIsActive(branchIdA)).toBe(true);
    });

    it('OWNER can create additional branches', async () => {
      const res = await postBranch(accessTokenA, 'B3').expect(201);
      expect(res.body.businessId).toBe(businessIdA);
      expect(res.body.isActive).toBe(true);
    });

    // ------------------------------------------------- foreign / no membership
    it('foreign-tenant user cannot update branch status or create branches (403, no mutation)', async () => {
      // user B owns business B but has NO membership in business A.
      const before = await branchIsActive(branchIdA2);
      const res = await patchBranchStatus(accessTokenB, branchIdA2, false);
      expect(res.status).toBe(403);
      expect(await branchIsActive(branchIdA2)).toBe(before);

      await postBranch(accessTokenB, 'BX').expect(403);
      await patchBusinessStatus(accessTokenB, 'SUSPENDED').expect(403);
      expect((await prisma.business.findUniqueOrThrow({ where: { id: businessIdA } })).status).toBe(
        'ACTIVE',
      );
    });

    it('authenticated user without any membership cannot administer (403)', async () => {
      const before = await branchIsActive(branchIdA);
      await patchBranchStatus(tokenNobody, branchIdA, false).expect(403);
      expect(await branchIsActive(branchIdA)).toBe(before);

      await postBranch(tokenNobody, 'BN').expect(403);
      await patchBusinessStatus(tokenNobody, 'SUSPENDED').expect(403);
    });

    it('nonexistent branch returns 404', async () => {
      await patchBranchStatus(accessTokenA, randomUUID(), false).expect(404);
    });

    // ------------------------------------------------------------ MANAGER
    it('MANAGER cannot update branch status even with an explicit assignment', async () => {
      await prisma.membershipBranchAssignment.create({
        data: {
          id: randomUUID(),
          businessId: businessIdA,
          membershipId: membershipManagerId,
          branchId: branchIdA2,
        },
      });

      for (const branchId of [branchIdA, branchIdA2]) {
        const before = await branchIsActive(branchId);
        await patchBranchStatus(tokenManager, branchId, false).expect(403);
        expect(await branchIsActive(branchId)).toBe(before);
      }
    });

    it('MANAGER cannot create branches or change business status (403)', async () => {
      await postBranch(tokenManager, 'BM').expect(403);
      await patchBusinessStatus(tokenManager, 'SUSPENDED').expect(403);
      expect((await prisma.business.findUniqueOrThrow({ where: { id: businessIdA } })).status).toBe(
        'ACTIVE',
      );
    });

    // ------------------------------------------------------------ CASHIER
    it('CASHIER cannot update branch status even with an explicit assignment', async () => {
      await prisma.membershipBranchAssignment.create({
        data: {
          id: randomUUID(),
          businessId: businessIdA,
          membershipId: membershipCashierId,
          branchId: branchIdA,
        },
      });

      const before = await branchIsActive(branchIdA);
      await patchBranchStatus(tokenCashier, branchIdA, false).expect(403);
      expect(await branchIsActive(branchIdA)).toBe(before);
    });

    it('CASHIER cannot create branches or change business status (403)', async () => {
      await postBranch(tokenCashier, 'BC').expect(403);
      await patchBusinessStatus(tokenCashier, 'SUSPENDED').expect(403);
    });

    // -------------------------------------------------------- OWNER second account
    it('second OWNER membership can update branch status and create branches', async () => {
      // userB already has an OWNER membership in businessB (created by registration).
      // Add an OWNER membership for businessA to test owner admin operations.
      const userB = await prisma.user.findUniqueOrThrow({ where: { email: emailB } });
      await addMembership(userB.id, 'OWNER');

      await patchBranchStatus(accessTokenB, branchIdA2, false).expect(200);
      expect(await branchIsActive(branchIdA2)).toBe(false);
      await patchBranchStatus(accessTokenB, branchIdA2, true).expect(200);
      expect(await branchIsActive(branchIdA2)).toBe(true);

      const res = await postBranch(accessTokenB, 'B4').expect(201);
      expect(res.body.businessId).toBe(businessIdA);
    });

    it('second OWNER can suspend and restore business status', async () => {
      await patchBusinessStatus(accessTokenB, 'SUSPENDED').expect(200);
      expect((await prisma.business.findUniqueOrThrow({ where: { id: businessIdA } })).status).toBe(
        'SUSPENDED',
      );

      await patchBusinessStatus(accessTokenB, 'ACTIVE').expect(200);
      expect((await prisma.business.findUniqueOrThrow({ where: { id: businessIdA } })).status).toBe(
        'ACTIVE',
      );
    });

    it('suspended membership loses all admin access (403, no mutation)', async () => {
      // Suspend user B's OWNER membership in business A.
      const adminMembership = await prisma.membership.findFirstOrThrow({
        where: { businessId: businessIdA, user: { email: emailB } },
      });
      await prisma.membership.update({
        where: { id: adminMembership.id },
        data: { status: 'SUSPENDED' },
      });

      const before = await branchIsActive(branchIdA2);
      await patchBranchStatus(accessTokenB, branchIdA2, false).expect(403);
      expect(await branchIsActive(branchIdA2)).toBe(before);

      await postBranch(accessTokenB, 'BS').expect(403);
      await patchBusinessStatus(accessTokenB, 'SUSPENDED').expect(403);
      expect((await prisma.business.findUniqueOrThrow({ where: { id: businessIdA } })).status).toBe(
        'ACTIVE',
      );
    });
  });
});
