import type { INestApplication } from '@nestjs/common';
import { ValidationPipe } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter';
import { PrismaService } from '../../src/database/prisma.service';
import { ensurePlatformInitialized } from '../../src/platform-init/platform-init';
import { registrationFields } from './registration-fields';

/**
 * P8 — reports endpoint authorization against real PostgreSQL.
 * Verifies the reports.view / reports.branch gate: OWNER and MANAGER read
 * reports (branch-scoped), CASHIER and non-members are denied.
 */

const runId = Date.now().toString(36);
const PASSWORD = 'ReportsPass123!';
const emailOwner = `reports-owner-${runId}@test.local`;
const emailManager = `reports-mgr-${runId}@test.local`;
const emailCashier = `reports-cash-${runId}@test.local`;
const emailOther = `reports-other-${runId}@test.local`;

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

describe('Reports live integration (real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tokenOwner = '';
  let tokenManager = '';
  let tokenCashier = '';
  let tokenOther = '';
  let businessId = '';
  let branchA = '';
  let branchB = '';
  let variantId = '';

  const api = (t: string) => {
    const s = app.getHttpServer();
    return {
      get: (p: string) => request(s).get(p).set('Authorization', `Bearer ${t}`),
    };
  };
  const report = (t: string, path: string) =>
    api(t).get(`/api/v1/businesses/${businessId}/reports/${path}`);

  async function registerLogin(email: string, name: string) {
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ ...registrationFields(email, name), password: PASSWORD })
      .expect(201);
    const l = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return l.body.accessToken as string;
  }

  async function addMember(email: string, roleCode: string, branchIds: string[] = []) {
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    const role = await prisma.role.findFirstOrThrow({
      where: { code: roleCode, businessId: null },
    });
    const membership = await prisma.membership.create({
      data: {
        id: randomUUID(),
        businessId,
        userId: user.id,
        roleId: role.id,
        status: 'ACTIVE',
        isOwner: false,
        joinedAt: new Date(),
      },
    });
    for (const branchId of branchIds) {
      await prisma.membershipBranchAssignment.create({
        data: { businessId, membershipId: membership.id, branchId },
      });
    }
    return membership;
  }

  beforeAll(async () => {
    app = await buildApp();
    prisma = app.get(PrismaService);
    await ensurePlatformInitialized(prisma);

    tokenOwner = await registerLogin(emailOwner, 'Reports Owner');
    const biz = await request(app.getHttpServer())
      .post('/api/v1/businesses')
      .set('Authorization', `Bearer ${tokenOwner}`)
      .send({
        name: `Reports Biz ${runId}`,
        businessType: 'GROCERY',
        firstBranch: { name: 'Main', code: 'M1' },
      })
      .expect(201);
    businessId = biz.body.business.id;
    branchA = biz.body.branch.id;
    const brB = await request(app.getHttpServer())
      .post(`/api/v1/businesses/${businessId}/branches`)
      .set('Authorization', `Bearer ${tokenOwner}`)
      .send({ name: 'Second', code: 'S2' })
      .expect(201);
    branchB = brB.body.id;

    const product = await prisma.product.create({
      data: { businessId, sku: `SKU-${runId}`, name: `Report Widget ${runId}`, status: 'ACTIVE' },
    });
    const variant = await prisma.productVariant.create({
      data: {
        businessId,
        productId: product.id,
        sku: `V-${runId}`,
        name: 'Default',
        isDefault: true,
      },
    });
    variantId = variant.id;
    await prisma.priceList.create({
      data: {
        businessId,
        name: 'Default',
        isDefault: true,
        status: 'ACTIVE',
        prices: {
          create: [{ variantId, amount: 50, effectiveFrom: new Date('2020-01-01') }],
        },
      },
    });
    // Stock at BOTH branches so branch scoping is observable.
    for (const branchId of [branchA, branchB]) {
      await request(app.getHttpServer())
        .post(`/api/v1/businesses/${businessId}/inventory/branches/${branchId}/receipts`)
        .set('Authorization', `Bearer ${tokenOwner}`)
        .send({ lines: [{ variantId, quantity: 10 }] })
        .expect(201);
    }

    tokenManager = await registerLogin(emailManager, 'Reports Manager');
    tokenCashier = await registerLogin(emailCashier, 'Reports Cashier');
    tokenOther = await registerLogin(emailOther, 'Reports Outsider');
    // Manager is branch-scoped to branchA only.
    await addMember(emailManager, 'MANAGER', [branchA]);
    await addMember(emailCashier, 'CASHIER', [branchA]);
    // emailOther gets no membership in this business.
  }, 90000);

  afterAll(async () => {
    const emails = [emailOwner, emailManager, emailCashier, emailOther];
    const users = await prisma.user.findMany({
      where: { email: { in: emails } },
      select: { id: true },
    });
    const userIds = users.map((u) => u.id);
    const businesses = await prisma.business.findMany({
      where: { memberships: { some: { userId: { in: userIds } } } },
      select: { id: true },
    });
    const ids = businesses.map((b) => b.id);
    for (const bid of ids) {
      await prisma.stockMovement.deleteMany({ where: { businessId: bid } });
      await prisma.stockBalance.deleteMany({ where: { businessId: bid } });
      await prisma.inventoryBatch.deleteMany({ where: { businessId: bid } });
      await prisma.productPrice.deleteMany({ where: { businessId: bid } });
      await prisma.priceList.deleteMany({ where: { businessId: bid } });
      await prisma.productVariant.deleteMany({ where: { businessId: bid } });
      await prisma.product.deleteMany({ where: { businessId: bid } });
      await prisma.branch.deleteMany({ where: { businessId: bid } });
      await prisma.membershipBranchAssignment.deleteMany({
        where: { membership: { businessId: bid } },
      });
      await prisma.businessConfiguration.deleteMany({ where: { businessId: bid } });
      await prisma.business.updateMany({ where: { id: bid }, data: { ownerMembershipId: null } });
      await prisma.membership.deleteMany({ where: { businessId: bid } });
      await prisma.attributeDefinition.deleteMany({ where: { businessId: bid } });
      await prisma.unit.deleteMany({ where: { businessId: bid } });
      await prisma.category.deleteMany({ where: { businessId: bid } });
    }
    await prisma.business.deleteMany({ where: { id: { in: ids } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userCredential.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('owner reads every report endpoint with real data', async () => {
    for (const path of [
      'health',
      'meta?startDate=2020-01-01&endDate=2030-01-01',
      'inventory/stock-balance',
      'inventory/low-stock',
      'inventory/stock-movements',
      'inventory/valuation',
    ]) {
      const res = await report(tokenOwner, path);
      expect(res.status).toBe(200);
    }

    const balance = await report(tokenOwner, 'inventory/stock-balance');
    expect(balance.body.data.length).toBeGreaterThanOrEqual(2);
    const branchIds = new Set(balance.body.data.map((r: { branchId: string }) => r.branchId));
    expect(branchIds.has(branchA)).toBe(true);
    expect(branchIds.has(branchB)).toBe(true);
    expect(balance.body.data[0].productName).toContain('Report Widget');
    expect(balance.body.hasData).toBe(true);
  });

  it('manager reads reports scoped to assigned branches only', async () => {
    const balance = await report(tokenManager, 'inventory/stock-balance');
    expect(balance.status).toBe(200);
    expect(balance.body.data.length).toBeGreaterThan(0);
    for (const row of balance.body.data) {
      expect(row.branchId).toBe(branchA);
    }

    // Requesting an unassigned branch explicitly is denied.
    const filtered = await report(tokenManager, `inventory/stock-balance?branchId=${branchB}`);
    expect(filtered.status).toBe(403);
  });

  it('cashier is denied all report endpoints', async () => {
    for (const path of [
      'health',
      'meta?startDate=2020-01-01&endDate=2030-01-01',
      'inventory/stock-balance',
      'inventory/low-stock',
      'inventory/stock-movements',
      'inventory/valuation',
    ]) {
      const res = await report(tokenCashier, path);
      expect(res.status).toBe(403);
    }
  });

  it('non-member is denied by business access guard', async () => {
    const res = await report(tokenOther, 'inventory/stock-balance');
    expect([401, 403]).toContain(res.status);
  });
});
