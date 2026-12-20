import type { INestApplication } from '@nestjs/common';
import { ValidationPipe } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter';
import { PrismaService } from '../../src/database/prisma.service';
import { ensurePlatformInitialized } from '../../src/platform-init/platform-init';

/** P5.2 — register sessions (CashierShift) live integration tests. */

const runId = Date.now().toString(36);
const PASSWORD = 'ShiftPass123!';
const emailOwner = `shift-owner-${runId}@test.local`;
const emailCashier = `shift-cash-${runId}@test.local`;
const emailCashier2 = `shift-cash2-${runId}@test.local`;
const emailAdmin = `shift-admin-${runId}@test.local`;
const emailManager = `shift-mgr-${runId}@test.local`;
const emailOther = `shift-other-${runId}@test.local`;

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

describe('Register sessions live integration (real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tokenOwner = '';
  let tokenCashier = '';
  let tokenCashier2 = '';
  let tokenAdmin = '';
  let tokenManager = '';
  let tokenOther = '';
  let businessId = '';
  let branchA = '';
  let branchB = '';
  let variantId = '';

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
  const open = (t: string, branch: string, body: unknown = { openingFloat: 500 }) =>
    api(t).post(`/api/v1/businesses/${businessId}/branches/${branch}/register-sessions`, body);
  const current = (t: string, branch: string) =>
    api(t).get(`/api/v1/businesses/${businessId}/branches/${branch}/register-sessions/current`);
  const close = (t: string, sessionId: string, body: unknown = { actualCash: 0 }) =>
    api(t).post(`/api/v1/businesses/${businessId}/register-sessions/${sessionId}/close`, body);
  const sell = (t: string, branch: string, body: unknown) =>
    api(t).post(`/api/v1/businesses/${businessId}/branches/${branch}/sales`, body);
  const checkout = (lines: { variantId: string; quantity: number }[], extra = {}) => ({
    lines,
    payment: { method: 'CASH', amountTendered: 100000 },
    ...extra,
  });

  async function registerLogin(email: string, name: string) {
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email, fullName: name, password: PASSWORD })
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

    tokenOwner = await registerLogin(emailOwner, 'Shift Owner');
    const biz = await request(app.getHttpServer())
      .post('/api/v1/businesses')
      .set('Authorization', `Bearer ${tokenOwner}`)
      .send({
        name: `Shift Biz ${runId}`,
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
    await request(app.getHttpServer())
      .post(`/api/v1/businesses/${businessId}/inventory/branches/${branchA}/receipts`)
      .set('Authorization', `Bearer ${tokenOwner}`)
      .send({ lines: [{ variantId, quantity: 200 }] })
      .expect(201);

    tokenCashier = await registerLogin(emailCashier, 'Shift Cashier');
    tokenCashier2 = await registerLogin(emailCashier2, 'Shift Cashier Two');
    tokenAdmin = await registerLogin(emailAdmin, 'Shift Admin');
    tokenManager = await registerLogin(emailManager, 'Shift Manager');
    tokenOther = await registerLogin(emailOther, 'Other Owner');
    await addMember(emailCashier, 'CASHIER', [branchA]);
    await addMember(emailCashier2, 'CASHIER', [branchA]);
    await addMember(emailManager, 'MANAGER', [branchA]);
    // Note: emailAdmin is registered but not given membership
  }, 90000);

  afterAll(async () => {
    const emails = [emailOwner, emailCashier, emailCashier2, emailAdmin, emailManager, emailOther];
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
      await prisma.shiftCashMovement.deleteMany({ where: { businessId: bid } });
      await prisma.refundAllocation.deleteMany({ where: { businessId: bid } });
      await prisma.refund.deleteMany({ where: { businessId: bid } });
      await prisma.returnLine.deleteMany({ where: { businessId: bid } });
      await prisma.returnRequest.deleteMany({ where: { businessId: bid } });
      await prisma.receipt.deleteMany({ where: { businessId: bid } });
      await prisma.saleVoid.deleteMany({ where: { businessId: bid } });
      await prisma.salePayment.deleteMany({ where: { businessId: bid } });
      await prisma.saleLine.deleteMany({ where: { businessId: bid } });
      await prisma.sale.deleteMany({ where: { businessId: bid } });
      await prisma.cashierShift.deleteMany({ where: { businessId: bid } });
      await prisma.posTerminal.deleteMany({ where: { businessId: bid } });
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

  it('owner opens a session: float, terminal and status recorded', async () => {
    const res = await open(tokenOwner, branchA, { openingFloat: 1000 });
    expect(res.status).toBe(201);
    const s = res.body;
    expect(s.openingFloat).toBe(1000);
    expect(s.status).toBe('open');
    expect(s.registerName).toBeTruthy();
    expect(s.terminalId).toBeTruthy();
    expect(s.openedByName).toBe('Shift Owner');

    const db = await prisma.cashierShift.findUniqueOrThrow({ where: { id: s.id } });
    expect(Number(db.openingCash)).toBe(1000);
    expect(db.status).toBe('OPEN');
    // Default terminal was provisioned for the branch.
    const terminal = await prisma.posTerminal.findUniqueOrThrow({
      where: { businessId_id: { businessId, id: db.terminalId } },
    });
    expect(terminal.branchId).toBe(branchA);

    // Current session resolves for the owner.
    const cur = await current(tokenOwner, branchA);
    expect(cur.status).toBe(200);
    expect(cur.body.id).toBe(s.id);

    // Duplicate open on the same branch/terminal is rejected.
    const dup = await open(tokenOwner, branchA, { openingFloat: 10 });
    expect(dup.status).toBe(409);

    // Negative float rejected.
    const bad = await api(tokenOwner).post(
      `/api/v1/businesses/${businessId}/branches/${branchB}/register-sessions`,
      { openingFloat: -5 },
    );
    expect(bad.status).toBe(400);

    // Owner closes it to keep later tests independent.
    const closed = await close(tokenOwner, s.id, { actualCash: 1000 });
    expect(closed.status).toBe(200);
    expect(closed.body.status).toBe('closed');
    expect(Number(closed.body.expectedCash)).toBe(1000);
    expect(Number(closed.body.difference)).toBe(0);
    // Duplicate close rejected.
    const again = await close(tokenOwner, s.id, { actualCash: 1000 });
    expect(again.status).toBe(409);
  });

  it('cashier opens at assigned branch only; admin/manager/outsider denied', async () => {
    const okRes = await open(tokenCashier, branchA, { openingFloat: 200 });
    expect(okRes.status).toBe(201);
    const sessionId = okRes.body.id;

    // Cashier has no assignment on branchB.
    const denied = await open(tokenCashier, branchB, { openingFloat: 100 });
    expect([403, 404]).toContain(denied.status);

    // Non-member (emailAdmin) has no access.
    const admOpen = await open(tokenAdmin, branchA, { openingFloat: 100 });
    expect([403, 404]).toContain(admOpen.status);
    const admList = await api(tokenAdmin).get(`/api/v1/businesses/${businessId}/register-sessions`);
    expect([403, 404]).toContain(admList.status);

    // Outsider business has no access at all.
    const out = await open(tokenOther, branchA, { openingFloat: 100 });
    expect([403, 404]).toContain(out.status);
    const outList = await api(tokenOther).get(`/api/v1/businesses/${businessId}/register-sessions`);
    expect([403, 404]).toContain(outList.status);

    // The session belongs to the cashier — closing their own session works.
    const own = await current(tokenCashier, branchA);
    expect(own.body.id).toBe(sessionId);
    await close(tokenCashier, sessionId, { actualCash: 200 });

    // MANAGER has pos.access in the assigned branch. The branch has a single
    // provisioned terminal, so the manager can only open once the cashier's
    // session on that register is closed (one open session per terminal).
    const mgrOpen = await open(tokenManager, branchA, { openingFloat: 100 });
    expect(mgrOpen.status).toBe(201);
    await close(tokenManager, mgrOpen.body.id, { actualCash: 100 });
  });

  it("cashier cannot close another cashier's session; owner can", async () => {
    // Owner opens a session on branchB.
    const ownerSession = (await open(tokenOwner, branchB, { openingFloat: 300 })).body;
    expect(ownerSession.id).toBeTruthy();

    // Cashier cannot close a session on an unassigned branch.
    const cashCloseB = await close(tokenCashier, ownerSession.id, { actualCash: 300 });
    expect([403, 404]).toContain(cashCloseB.status);

    // A second cashier on the SAME branch also cannot close cashier1's
    // session — closing another cashier's till requires sales.view.
    const ownerOnA = (await open(tokenOwner, branchA, { openingFloat: 50 })).body;
    const crossClose = await close(tokenCashier2, ownerOnA.id, { actualCash: 50 });
    expect(crossClose.status).toBe(403);
    await close(tokenOwner, ownerOnA.id, { actualCash: 50 });

    // Owner (sales.view oversight) closes sessions across the business.
    const ownerClose = await close(tokenOwner, ownerSession.id, { actualCash: 300 });
    expect(ownerClose.status).toBe(200);
  });

  it('cash sale is attributed to the open session and expected cash is computed', async () => {
    const session = (await open(tokenCashier, branchA, { openingFloat: 500 })).body;
    expect(session.id).toBeTruthy();

    // Checkout WITHOUT explicit shiftId auto-attaches the caller's open session.
    const sale = (await sell(tokenCashier, branchA, checkout([{ variantId, quantity: 2 }]))).body;
    expect(sale.status ?? sale.id).toBeTruthy();
    const dbSale = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id } });
    expect(dbSale.shiftId).toBe(session.id);
    expect(dbSale.terminalId).toBe(session.terminalId);

    const movement = await prisma.shiftCashMovement.findFirst({
      where: { businessId, shiftId: session.id, type: 'SALE' },
    });
    expect(movement).not.toBeNull();
    expect(Number(movement!.amount)).toBe(100); // 2 × 50

    // Explicit shiftId path also works.
    const sale2 = (
      await sell(
        tokenCashier,
        branchA,
        checkout([{ variantId, quantity: 1 }], { shiftId: session.id }),
      )
    ).body;
    const dbSale2 = await prisma.sale.findUniqueOrThrow({ where: { id: sale2.id } });
    expect(dbSale2.shiftId).toBe(session.id);

    // Close: expected = 500 + 100 + 50 = 650. Count 640 → variance -10.
    const closed = await close(tokenCashier, session.id, { actualCash: 640 });
    expect(closed.status).toBe(200);
    expect(Number(closed.body.expectedCash)).toBe(650);
    expect(Number(closed.body.actualCash)).toBe(640);
    expect(Number(closed.body.difference)).toBe(-10);
    expect(closed.body.closedByName).toBe('Shift Cashier');

    const dbShift = await prisma.cashierShift.findUniqueOrThrow({ where: { id: session.id } });
    expect(dbShift.status).toBe('CLOSED');
    expect(dbShift.closedByMembershipId).not.toBeNull();
    expect(dbShift.closedAt).not.toBeNull();
  });

  it('voided cash sale and cash refund reduce expected cash', async () => {
    const session = (await open(tokenCashier, branchA, { openingFloat: 100 })).body;

    const sale = (
      await sell(
        tokenCashier,
        branchA,
        checkout([{ variantId, quantity: 1 }], {
          idempotencyKey: `shift-void-${runId}`,
        }),
      )
    ).body; // 50 ETB
    // Void it (owner has sales.view).
    const v = await api(tokenOwner).post(`/api/v1/businesses/${businessId}/sales/${sale.id}/void`, {
      reason: 'test void',
    });
    expect(v.status).toBe(200);

    const refundMove = await prisma.shiftCashMovement.findFirst({
      where: { businessId, shiftId: session.id, type: 'REFUND' },
    });
    expect(refundMove).not.toBeNull();

    const closed = await close(tokenCashier, session.id, { actualCash: 100 });
    expect(closed.status).toBe(200);
    expect(Number(closed.body.expectedCash)).toBe(100); // sale + void cancel out
  });

  it('cash return refund reduces expected cash; card sale adds no cash movement', async () => {
    const session = (await open(tokenCashier, branchA, { openingFloat: 0 })).body;

    const sale = (
      await sell(
        tokenCashier,
        branchA,
        checkout([{ variantId, quantity: 4 }], { idempotencyKey: `shift-ret-${runId}` }),
      )
    ).body; // 200 ETB cash
    const saleLineId = sale.items[0].lineId;

    // Return 1 unit for cash → -50.
    const ret = await api(tokenCashier).post(
      `/api/v1/businesses/${businessId}/sales/${sale.id}/returns`,
      {
        lines: [{ saleLineId, quantity: 1, reason: 'damaged', restock: true }],
        refundMethod: 'CASH',
        idempotencyKey: `shift-ret-${runId}-1`,
      },
    );
    expect(ret.status).toBe(201);

    const closed = await close(tokenCashier, session.id, { actualCash: 150 });
    expect(closed.status).toBe(200);
    expect(Number(closed.body.expectedCash)).toBe(150); // 200 - 50
    expect(Number(closed.body.difference)).toBe(0);
  });

  it('history lists sessions with status filter and detail endpoint works', async () => {
    const list = await api(tokenOwner).get(
      `/api/v1/businesses/${businessId}/register-sessions?status=CLOSED&pageSize=50`,
    );
    expect(list.status).toBe(200);
    expect(list.body.items.length).toBeGreaterThanOrEqual(4);
    expect(list.body.items.every((s: { status: string }) => s.status === 'closed')).toBe(true);

    const first = list.body.items[0];
    const detail = await api(tokenOwner).get(
      `/api/v1/businesses/${businessId}/register-sessions/${first.id}`,
    );
    expect(detail.status).toBe(200);
    expect(detail.body.id).toBe(first.id);
    expect(detail.body.expectedCash).toBeDefined();
  });
});
