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

/** P5c — LIVE sales integration tests against real PostgreSQL. */

const runId = Date.now().toString(36);
const PASSWORD = 'SalesPass123!';
const emailOwner = `sales-owner-${runId}@test.local`;
const emailCashier = `sales-cash-${runId}@test.local`;
const emailAdmin = `sales-admin-${runId}@test.local`;
const emailOther = `sales-other-${runId}@test.local`;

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

describe('Sales live integration (real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tokenOwner = '';
  let tokenCashier = '';
  let tokenAdmin = '';
  let tokenOther = '';
  let businessId = '';
  let branchA = '';
  let branchB = '';
  let variantId = '';
  let variantId2 = '';

  const api = (t: string) => {
    const s = app.getHttpServer();
    return {
      get: (p: string) => request(s).get(p).set('Authorization', `Bearer ${t}`),
      post: (p: string, b?: unknown) =>
        request(s)
          .post(p)
          .set('Authorization', `Bearer ${t}`)
          .send(b ?? {}),
    };
  };
  const sell = (t: string, b: string, body: unknown) =>
    api(t).post(`/api/v1/businesses/${businessId}/branches/${b}/sales`, body);
  const checkout = (
    lines: { variantId: string; quantity: number }[],
    extra: Record<string, unknown> = {},
  ) => ({
    lines,
    payment: { method: 'CASH', amountTendered: 100000 },
    ...extra,
  });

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

  async function onHand(branchId: string, variantId: string) {
    const b = await prisma.stockBalance.findUnique({
      where: { branchId_variantId: { branchId, variantId } },
    });
    return b ? Number(b.quantityOnHand) : 0;
  }

  beforeAll(async () => {
    app = await buildApp();
    prisma = app.get(PrismaService);
    await ensurePlatformInitialized(prisma);

    tokenOwner = await registerLogin(emailOwner, 'Sales Owner');
    const biz = await request(app.getHttpServer())
      .post('/api/v1/businesses')
      .set('Authorization', `Bearer ${tokenOwner}`)
      .send({
        name: `Sales Biz ${runId}`,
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
      data: { businessId, sku: `SKU-${runId}`, name: `Widget ${runId}`, status: 'ACTIVE' },
    });
    const v1 = await prisma.productVariant.create({
      data: {
        businessId,
        productId: product.id,
        sku: `V1-${runId}`,
        name: 'Default',
        isDefault: true,
      },
    });
    const v2 = await prisma.productVariant.create({
      data: { businessId, productId: product.id, sku: `V2-${runId}`, name: 'Alt' },
    });
    variantId = v1.id;
    variantId2 = v2.id;

    // Default price list + prices (ETB 50 / 80).
    await prisma.priceList.create({
      data: {
        businessId,
        name: 'Default',
        isDefault: true,
        status: 'ACTIVE',
        prices: {
          create: [
            { variantId, amount: 50, effectiveFrom: new Date('2020-01-01') },
            { variantId: variantId2, amount: 80, effectiveFrom: new Date('2020-01-01') },
          ],
        },
      },
    });

    // Seed stock via the real inventory API.
    const invBase = `/api/v1/businesses/${businessId}/inventory/branches`;
    await request(app.getHttpServer())
      .post(`${invBase}/${branchA}/receipts`)
      .set('Authorization', `Bearer ${tokenOwner}`)
      .send({
        lines: [
          { variantId, quantity: 100 },
          { variantId: variantId2, quantity: 50 },
        ],
      })
      .expect(201);

    tokenCashier = await registerLogin(emailCashier, 'Sales Cashier');
    tokenAdmin = await registerLogin(emailAdmin, 'Sales Admin');
    tokenOther = await registerLogin(emailOther, 'Other Owner');
    const uid = async (e: string) =>
      (await prisma.user.findUniqueOrThrow({ where: { email: e } })).id;
    const role = await prisma.role.findFirstOrThrow({
      where: { code: 'CASHIER', businessId: null },
    });
    const cashMembership = await prisma.membership.create({
      data: {
        id: randomUUID(),
        businessId,
        userId: await uid(emailCashier),
        roleId: role.id,
        status: 'ACTIVE',
        isOwner: false,
        joinedAt: new Date(),
      },
    });
    await prisma.membershipBranchAssignment.create({
      data: { businessId, membershipId: cashMembership.id, branchId: branchA },
    });
    // Note: emailAdmin is registered but not given membership
    // to test non-member access denial
  }, 90000);

  afterAll(async () => {
    const emails = [emailOwner, emailCashier, emailAdmin, emailOther];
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
      await prisma.refundAllocation.deleteMany({ where: { businessId: bid } });
      await prisma.refund.deleteMany({ where: { businessId: bid } });
      await prisma.returnLine.deleteMany({ where: { businessId: bid } });
      await prisma.returnRequest.deleteMany({ where: { businessId: bid } });
      await prisma.receipt.deleteMany({ where: { businessId: bid } });
      await prisma.saleVoid.deleteMany({ where: { businessId: bid } });
      await prisma.saleDiscount.deleteMany({ where: { businessId: bid } });
      await prisma.salePayment.deleteMany({ where: { businessId: bid } });
      await prisma.saleLine.deleteMany({ where: { businessId: bid } });
      await prisma.sale.deleteMany({ where: { businessId: bid } });
      await prisma.idempotencyRecord.deleteMany({ where: { businessId: bid } });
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
      // Industry seed bootstrap creates reference rows for every business.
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

  it('successful checkout: sale + lines + payment + receipt + stock deduction', async () => {
    const before = await onHand(branchA, variantId);
    const res = await sell(
      tokenOwner,
      branchA,
      checkout([{ variantId, quantity: 3 }], { idempotencyKey: `sale-${runId}-1` }),
    );
    expect(res.status).toBe(201);
    const sale = res.body;
    expect(sale.receiptNumber ?? sale.receiptNo).toBeTruthy();
    expect(Number(sale.total)).toBe(150); // 3 × 50 server-side price
    expect(sale.items[0].unitPrice).toBe(50);
    expect(await onHand(branchA, variantId)).toBe(before - 3);

    const dbSale = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id } });
    expect(dbSale.status).toBe('COMPLETED');
    expect(Number(dbSale.subtotal)).toBe(150);
    const pay = await prisma.salePayment.findFirst({ where: { saleId: sale.id } });
    expect(pay?.method).toBe('CASH');
    const rcpt = await prisma.receipt.findUnique({ where: { saleId: sale.id } });
    expect(rcpt?.receiptNumber).toBeTruthy();
    const mv = await prisma.stockMovement.findFirst({
      where: { businessId, referenceType: 'SALE', referenceId: sale.id, type: 'SALE' },
    });
    expect(mv).not.toBeNull();
    expect(Number(mv!.quantityDelta)).toBe(-3);
  });

  it('duplicate idempotencyKey returns same sale without double deduction', async () => {
    const before = await onHand(branchA, variantId);
    const body = checkout([{ variantId, quantity: 2 }], { idempotencyKey: `sale-${runId}-dup` });
    const r1 = await sell(tokenOwner, branchA, body);
    const r2 = await sell(tokenOwner, branchA, body);
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r2.body.id).toBe(r1.body.id);
    expect(await onHand(branchA, variantId)).toBe(before - 2);
    const count = await prisma.sale.count({
      where: { businessId, receiptNumber: r1.body.receiptNumber ?? r1.body.receiptNo },
    });
    expect(count).toBe(1);
  });

  it('concurrent checkouts deduct correctly (no oversell, no lost update)', async () => {
    // variantId2 has 50 at branchA; sell 10×6 concurrently = 60 > 50 → some fail.
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        sell(
          tokenOwner,
          branchA,
          checkout([{ variantId: variantId2, quantity: 6 }], {
            idempotencyKey: `race-${runId}-${i}`,
          }),
        ),
      ),
    );
    const okCount = results.filter((r) => r.status === 201).length;
    const onHandAfter = await onHand(branchA, variantId2);
    expect(onHandAfter).toBeGreaterThanOrEqual(0);
    expect(onHandAfter).toBe(50 - okCount * 6);
    // Never oversold: at most 8 sales (48 units).
    expect(okCount).toBeLessThanOrEqual(8);
  });

  it('rejects insufficient stock and rolls back atomically', async () => {
    const before = await onHand(branchA, variantId);
    const res = await sell(
      tokenOwner,
      branchA,
      checkout([{ variantId, quantity: 99999 }], { idempotencyKey: `sale-${runId}-over` }),
    );
    expect(res.status).toBe(400);
    expect(await onHand(branchA, variantId)).toBe(before);
    const saleCount = await prisma.sale.count({
      where: { businessId, operationId: null },
    });
    void saleCount;
  });

  it('discount beyond subtotal is rejected; valid discount applies', async () => {
    const bad = await sell(
      tokenOwner,
      branchA,
      checkout([{ variantId, quantity: 1 }], {
        discount: 100000,
        idempotencyKey: `sale-${runId}-baddisc`,
      }),
    );
    expect(bad.status).toBe(400);

    const good = await sell(
      tokenOwner,
      branchA,
      checkout([{ variantId, quantity: 2 }], {
        discount: 20,
        idempotencyKey: `sale-${runId}-gooddisc`,
      }),
    );
    expect(good.status).toBe(201);
    expect(Number(good.body.total)).toBe(80); // 100 - 20
    expect(Number(good.body.discount)).toBe(20);
  });

  it('cash tendered below total is rejected', async () => {
    const res = await sell(tokenOwner, branchA, {
      lines: [{ variantId, quantity: 1 }],
      payment: { method: 'CASH', amountTendered: 10 },
      idempotencyKey: `sale-${runId}-lowcash`,
    });
    expect(res.status).toBe(400);
  });

  it('unpriced variant cannot be sold', async () => {
    const p2 = await prisma.product.create({
      data: { businessId, sku: `NOPRICE-${runId}`, name: 'NoPrice', status: 'ACTIVE' },
    });
    const v = await prisma.productVariant.create({
      data: { businessId, productId: p2.id, sku: `NP-${runId}`, name: 'NP' },
    });
    await request(app.getHttpServer())
      .post(`/api/v1/businesses/${businessId}/inventory/branches/${branchA}/receipts`)
      .set('Authorization', `Bearer ${tokenOwner}`)
      .send({ lines: [{ variantId: v.id, quantity: 10 }] })
      .expect(201);
    const res = await sell(
      tokenOwner,
      branchA,
      checkout([{ variantId: v.id, quantity: 1 }], { idempotencyKey: `sale-${runId}-noprice` }),
    );
    expect(res.status).toBe(400);
  });

  it('sale void restores stock and blocks double void', async () => {
    const before = await onHand(branchA, variantId);
    const sale = (
      await sell(
        tokenOwner,
        branchA,
        checkout([{ variantId, quantity: 4 }], { idempotencyKey: `sale-${runId}-void` }),
      )
    ).body;
    expect(await onHand(branchA, variantId)).toBe(before - 4);

    const v = await api(tokenOwner).post(`/api/v1/businesses/${businessId}/sales/${sale.id}/void`, {
      reason: 'customer changed mind',
    });
    expect(v.status).toBe(200);
    expect(v.body.status).toBe('voided');
    expect(await onHand(branchA, variantId)).toBe(before);

    const again = await api(tokenOwner).post(
      `/api/v1/businesses/${businessId}/sales/${sale.id}/void`,
      { reason: 'again' },
    );
    expect(again.status).toBe(409);
  });

  it('partial then full return: restock, refund, over-return blocked', async () => {
    const before = await onHand(branchA, variantId);
    const sale = (
      await sell(
        tokenOwner,
        branchA,
        checkout([{ variantId, quantity: 5 }], { idempotencyKey: `sale-${runId}-ret` }),
      )
    ).body;
    const saleLineId = sale.items[0].lineId;
    expect(saleLineId).toBeTruthy();

    // Partial return of 2.
    const r1 = await api(tokenOwner).post(
      `/api/v1/businesses/${businessId}/sales/${sale.id}/returns`,
      {
        lines: [{ saleLineId, quantity: 2, reason: 'damaged', restock: true }],
        refundMethod: 'CASH',
        idempotencyKey: `ret-${runId}-1`,
      },
    );
    expect(r1.status).toBe(201);
    expect(await onHand(branchA, variantId)).toBe(before - 3);

    // Over-return of remaining+1 → 400.
    const over = await api(tokenOwner).post(
      `/api/v1/businesses/${businessId}/sales/${sale.id}/returns`,
      {
        lines: [{ saleLineId, quantity: 4, reason: 'x', restock: true }],
        refundMethod: 'CASH',
      },
    );
    expect(over.status).toBe(400);

    // Return remaining 3 → full restock.
    const r2 = await api(tokenOwner).post(
      `/api/v1/businesses/${businessId}/sales/${sale.id}/returns`,
      {
        lines: [{ saleLineId, quantity: 3, reason: 'changed mind', restock: true }],
        refundMethod: 'CASH',
        idempotencyKey: `ret-${runId}-2`,
      },
    );
    expect(r2.status).toBe(201);
    expect(await onHand(branchA, variantId)).toBe(before);

    // Refund records exist for both returns.
    const refunds = await prisma.refund.count({ where: { businessId, saleId: sale.id } });
    expect(refunds).toBe(2);
  });

  it('listSales filters by payment method and cashierMembershipId', async () => {
    const cashSale = (
      await sell(
        tokenOwner,
        branchA,
        checkout([{ variantId, quantity: 1 }], { idempotencyKey: `sale-${runId}-flt-cash` }),
      )
    ).body;
    const cardSale = (
      await sell(tokenOwner, branchA, {
        lines: [{ variantId, quantity: 1 }],
        payments: [{ method: 'CARD', amount: 50 }],
        idempotencyKey: `sale-${runId}-flt-card`,
      })
    ).body;
    expect(cardSale.id).toBeTruthy();

    const cashierSale = (
      await sell(
        tokenCashier,
        branchA,
        checkout([{ variantId, quantity: 1 }], { idempotencyKey: `sale-${runId}-flt-cashier` }),
      )
    ).body;

    const list = (qs: string) =>
      api(tokenOwner).get(`/api/v1/businesses/${businessId}/sales${qs}`);

    const byMethod = await list('?method=CARD&pageSize=100');
    expect(byMethod.status).toBe(200);
    const cardIds = byMethod.body.items.map((s: { id: string }) => s.id);
    expect(cardIds).toContain(cardSale.id);
    expect(cardIds).not.toContain(cashSale.id);
    expect(cardIds).not.toContain(cashierSale.id);

    const cashierUser = await prisma.user.findUniqueOrThrow({ where: { email: emailCashier } });
    const cashierMembership = await prisma.membership.findFirstOrThrow({
      where: { businessId, userId: cashierUser.id },
    });
    const byCashier = await list(`?cashierMembershipId=${cashierMembership.id}&pageSize=100`);
    expect(byCashier.status).toBe(200);
    const cashierIds = byCashier.body.items.map((s: { id: string }) => s.id);
    expect(cashierIds).toEqual([cashierSale.id]);

    // A till-only user (pos.access, no sales.view) sees only their own sales,
    // and an explicit cashierMembershipId cannot widen that scope.
    const cashierList = await api(tokenCashier).get(
      `/api/v1/businesses/${businessId}/sales?pageSize=100`,
    );
    expect(cashierList.status).toBe(200);
    const cashierSees = cashierList.body.items.map((s: { id: string }) => s.id);
    expect(cashierSees).toEqual([cashierSale.id]);
    const widened = await api(tokenCashier).get(
      `/api/v1/businesses/${businessId}/sales?cashierMembershipId=${cashierMembership.id}&pageSize=100`,
    );
    expect(widened.body.items.map((s: { id: string }) => s.id)).toEqual([cashierSale.id]);
  });

  it('permissions: cashier can sell at assigned branch, admin cannot sell, isolation holds', async () => {
    // Cashier checkout works at branchA.
    const c = await sell(
      tokenCashier,
      branchA,
      checkout([{ variantId, quantity: 1 }], { idempotencyKey: `sale-${runId}-cash` }),
    );
    expect(c.status).toBe(201);

    // Cashier cannot sell at branchB (not assigned).
    const cb = await sell(
      tokenCashier,
      branchB,
      checkout([{ variantId, quantity: 1 }], { idempotencyKey: `sale-${runId}-cashB` }),
    );
    expect([403, 404]).toContain(cb.status);

    // Non-member (emailAdmin has no membership) cannot read or sell.
    const adm = await sell(
      tokenAdmin,
      branchA,
      checkout([{ variantId, quantity: 1 }], { idempotencyKey: `sale-${runId}-adm` }),
    );
    expect([403, 404]).toContain(adm.status);
    const admList = await api(tokenAdmin).get(`/api/v1/businesses/${businessId}/sales`);
    expect([403, 404]).toContain(admList.status);

    // Outsider cannot read or sell.
    const out = await api(tokenOther).get(`/api/v1/businesses/${businessId}/sales`);
    expect([403, 404]).toContain(out.status);
    const outSell = await sell(
      tokenOther,
      branchA,
      checkout([{ variantId, quantity: 1 }], { idempotencyKey: `sale-${runId}-out` }),
    );
    expect([403, 404]).toContain(outSell.status);
  });
});
