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
 * P4c — LIVE inventory integration tests against real PostgreSQL.
 * Real AppModule + real PrismaService + supertest HTTP requests.
 * Covers receipts, adjustments, stocktakes, transfers (incl. partial),
 * expiry/quarantine/release, concurrency, idempotency, permissions and
 * branch isolation.
 */

const runId = Date.now().toString(36);
const PASSWORD = 'InvPass123!';
const emailOwner = `inv-owner-${runId}@test.local`;
const emailManager = `inv-mgr-${runId}@test.local`;
const emailCashier = `inv-cash-${runId}@test.local`;
const emailAdmin = `inv-admin-${runId}@test.local`;
const emailOther = `inv-other-${runId}@test.local`;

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

describe('Inventory live integration (real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  let tokenOwner = '';
  let tokenManager = '';
  let tokenCashier = '';
  let tokenAdmin = '';
  let tokenOther = '';
  let businessId = '';
  let branchA = '';
  let branchB = '';
  let otherBusinessId = '';
  let variantId = '';
  let variantId2 = '';

  const api = (token: string) => {
    const server = app.getHttpServer();
    return {
      get: (p: string) => request(server).get(p).set('Authorization', `Bearer ${token}`),
      post: (p: string, body?: unknown) =>
        request(server)
          .post(p)
          .set('Authorization', `Bearer ${token}`)
          .send(body ?? {}),
    };
  };
  const inv = (token: string) => ({
    balances: (b?: string) =>
      api(token).get(
        `/api/v1/businesses/${businessId}/inventory/balances${b ? `?branchId=${b}` : ''}`,
      ),
    movements: () => api(token).get(`/api/v1/businesses/${businessId}/inventory/movements`),
    receive: (b: string, body: unknown) =>
      api(token).post(`/api/v1/businesses/${businessId}/inventory/branches/${b}/receipts`, body),
    adjust: (b: string, body: unknown) =>
      api(token).post(`/api/v1/businesses/${businessId}/inventory/branches/${b}/adjustments`, body),
    stocktakes: () => api(token).get(`/api/v1/businesses/${businessId}/inventory/stocktakes`),
    createStocktake: (b: string, body: unknown) =>
      api(token).post(`/api/v1/businesses/${businessId}/inventory/branches/${b}/stocktakes`, body),
    stAction: (id: string, action: string, body?: unknown) =>
      api(token).post(
        `/api/v1/businesses/${businessId}/inventory/stocktakes/${id}/${action}`,
        body,
      ),
    transfers: () => api(token).get(`/api/v1/businesses/${businessId}/inventory/transfers`),
    createTransfer: (body: unknown) =>
      api(token).post(`/api/v1/businesses/${businessId}/inventory/transfers`, body),
    trAction: (id: string, action: string, body?: unknown) =>
      api(token).post(`/api/v1/businesses/${businessId}/inventory/transfers/${id}/${action}`, body),
    expiry: (q = '') => api(token).get(`/api/v1/businesses/${businessId}/inventory/expiry${q}`),
    quarantine: (b: string, batch: string, body?: unknown) =>
      api(token).post(
        `/api/v1/businesses/${businessId}/inventory/branches/${b}/batches/${batch}/quarantine`,
        body,
      ),
    release: (b: string, batch: string, body?: unknown) =>
      api(token).post(
        `/api/v1/businesses/${businessId}/inventory/branches/${b}/batches/${batch}/release`,
        body,
      ),
  });

  async function registerLogin(email: string, name: string): Promise<string> {
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ ...registrationFields(email, name), password: PASSWORD })
      .expect(201);
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return login.body.accessToken as string;
  }

  async function addMembership(userId: string, roleCode: string, branchIds: string[] = []) {
    const role = await prisma.role.findFirstOrThrow({
      where: { code: roleCode, businessId: null },
    });
    const membership = await prisma.membership.create({
      data: {
        id: randomUUID(),
        businessId,
        userId,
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
  }

  async function onHand(branchId: string, variant: string): Promise<number> {
    const b = await prisma.stockBalance.findUnique({
      where: { branchId_variantId: { branchId, variantId: variant } },
    });
    return b ? Number(b.quantityOnHand) : 0;
  }

  async function inTransit(branchId: string, variant: string): Promise<number> {
    const b = await prisma.stockBalance.findUnique({
      where: { branchId_variantId: { branchId, variantId: variant } },
    });
    return b ? Number(b.quantityInTransit) : 0;
  }

  beforeAll(async () => {
    app = await buildApp();
    prisma = app.get(PrismaService);
    await ensurePlatformInitialized(prisma);

    tokenOwner = await registerLogin(emailOwner, 'Inv Owner');

    const biz = await request(app.getHttpServer())
      .post('/api/v1/businesses')
      .set('Authorization', `Bearer ${tokenOwner}`)
      .send({
        name: `Inv Biz ${runId}`,
        businessType: 'GROCERY',
        firstBranch: { name: 'Branch A', code: 'BA' },
      })
      .expect(201);
    businessId = biz.body.business.id;
    branchA = biz.body.branch.id;

    const brB = await request(app.getHttpServer())
      .post(`/api/v1/businesses/${businessId}/branches`)
      .set('Authorization', `Bearer ${tokenOwner}`)
      .send({ name: 'Branch B', code: 'BB' })
      .expect(201);
    branchB = brB.body.id;

    // Products/variants seeded directly (product creation ≠ stock creation).
    const product = await prisma.product.create({
      data: {
        businessId,
        sku: `SKU-${runId}`,
        name: `Test Product ${runId}`,
        status: 'ACTIVE',
      },
    });
    const v1 = await prisma.productVariant.create({
      data: {
        businessId,
        productId: product.id,
        sku: `SKU-${runId}-V1`,
        name: 'Default',
        isDefault: true,
      },
    });
    const v2 = await prisma.productVariant.create({
      data: {
        businessId,
        productId: product.id,
        sku: `SKU-${runId}-V2`,
        name: 'Variant Two',
      },
    });
    variantId = v1.id;
    variantId2 = v2.id;

    // Second business for cross-tenant tests.
    const other = await request(app.getHttpServer())
      .post('/api/v1/businesses')
      .set('Authorization', `Bearer ${tokenOwner}`)
      .send({
        name: `Other Biz ${runId}`,
        businessType: 'FASHION',
        firstBranch: { name: 'Other Branch', code: 'OB' },
      })
      .expect(201);
    otherBusinessId = other.body.business.id;

    // Roles.
    tokenManager = await registerLogin(emailManager, 'Inv Manager');
    tokenCashier = await registerLogin(emailCashier, 'Inv Cashier');
    tokenAdmin = await registerLogin(emailAdmin, 'Inv Admin');
    tokenOther = await registerLogin(emailOther, 'Other Owner');
    const uid = async (e: string) =>
      (await prisma.user.findUniqueOrThrow({ where: { email: e } })).id;
    await addMembership(await uid(emailManager), 'MANAGER', [branchA]);
    await addMembership(await uid(emailCashier), 'CASHIER', [branchA]);
    // Note: emailAdmin is registered but not given membership
  }, 90000);

  afterAll(async () => {
    const emails = [emailOwner, emailManager, emailCashier, emailAdmin, emailOther];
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
    // Delete inventory rows first (FK restrict).
    for (const bid of businessIds) {
      await prisma.idempotencyRecord.deleteMany({ where: { businessId: bid } });
      await prisma.stockLossRecord.deleteMany({ where: { businessId: bid } });
      await prisma.stockMovement.deleteMany({ where: { businessId: bid } });
      await prisma.transferReceiptLine.deleteMany({ where: { businessId: bid } });
      await prisma.transferReceipt.deleteMany({ where: { businessId: bid } });
      await prisma.stockTransferLine.deleteMany({ where: { businessId: bid } });
      await prisma.stockTransfer.deleteMany({ where: { businessId: bid } });
      await prisma.inventoryAdjustmentLine.deleteMany({ where: { businessId: bid } });
      await prisma.inventoryAdjustment.deleteMany({ where: { businessId: bid } });
      await prisma.stocktakeLine.deleteMany({ where: { businessId: bid } });
      await prisma.stocktakeSession.deleteMany({ where: { businessId: bid } });
      await prisma.inventoryBatch.deleteMany({ where: { businessId: bid } });
      await prisma.stockBalance.deleteMany({ where: { businessId: bid } });
      await prisma.minStockSetting.deleteMany({ where: { businessId: bid } });
      await prisma.inventoryAlert.deleteMany({ where: { businessId: bid } });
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
    await prisma.business.deleteMany({ where: { id: { in: businessIds } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userCredential.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  // ------------------------------------------------------------- receipts
  it('receives stock: balance + RECEIPT movement + batch created', async () => {
    const res = await inv(tokenOwner).receive(branchA, {
      lines: [
        {
          variantId,
          quantity: 100,
          batchNumber: `LOT-${runId}-1`,
          expiryDate: '2027-06-01',
          unitCost: 10,
        },
      ],
      reference: 'PO-TEST-1',
      idempotencyKey: `rcpt-${runId}-1`,
    });
    expect(res.status).toBe(201);
    expect(await onHand(branchA, variantId)).toBe(100);

    const batch = await prisma.inventoryBatch.findFirst({
      where: { businessId, branchId: branchA, batchNumber: `LOT-${runId}-1` },
    });
    expect(batch).not.toBeNull();
    expect(Number(batch!.quantityRemaining)).toBe(100);

    const mv = await prisma.stockMovement.findFirst({
      where: { businessId, referenceType: 'MANUAL_RECEIPT' },
    });
    expect(mv?.type).toBe('RECEIPT');
    expect(Number(mv?.quantityDelta)).toBe(100);
  });

  it('duplicate idempotency key returns same receipt without double stock', async () => {
    const before = await onHand(branchA, variantId);
    const body = {
      lines: [{ variantId, quantity: 50 }],
      idempotencyKey: `rcpt-${runId}-dup`,
    };
    const r1 = await inv(tokenOwner).receive(branchA, body);
    const r2 = await inv(tokenOwner).receive(branchA, body);
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r2.body.id ?? r2.body).toEqual(r1.body.id ?? r1.body);
    expect(await onHand(branchA, variantId)).toBe(before + 50);
  });

  it('concurrent receipts with the SAME idempotency key apply stock exactly once', async () => {
    const before = await onHand(branchA, variantId);
    const body = {
      lines: [{ variantId, quantity: 30 }],
      idempotencyKey: `rcpt-${runId}-race`,
    };
    const [r1, r2] = await Promise.all([
      inv(tokenOwner).receive(branchA, body),
      inv(tokenOwner).receive(branchA, body),
    ]);
    // Both may succeed (one replays) or one may 409 — stock must apply once.
    expect([200, 201, 409]).toContain(r1.status);
    expect([200, 201, 409]).toContain(r2.status);
    expect(await onHand(branchA, variantId)).toBe(before + 30);
    const movements = await prisma.stockMovement.count({
      where: { businessId, sourceKey: `receipt:rcpt-${runId}-race:${variantId}:-` },
    });
    expect(movements).toBeLessThanOrEqual(1);
  });

  it('concurrent adjustments serialize: no lost updates, no negative stock', async () => {
    // Seed 120 units at branch B first.
    await inv(tokenOwner).receive(branchB, {
      lines: [{ variantId: variantId2, quantity: 120 }],
      idempotencyKey: `rcpt-${runId}-seedB`,
    });
    const before = await onHand(branchB, variantId2);
    // 10 parallel -10 adjustments against 60 units → all should succeed.
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        inv(tokenOwner).adjust(branchB, {
          lines: [
            {
              variantId: variantId2,
              quantityDelta: -10,
              reason: 'CORRECTION',
              reasonText: `parallel ${i}`,
            },
          ],
          idempotencyKey: `adj-${runId}-${i}`,
        }),
      ),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect(await onHand(branchB, variantId2)).toBe(before - 100);
    const count = await prisma.stockMovement.count({
      where: { businessId, branchId: branchB, variantId: variantId2, type: 'ADJUSTMENT' },
    });
    expect(count).toBe(10);

    // Drain to exactly zero, then verify negatives are rejected.
    const current = await onHand(branchB, variantId2);
    const drain = await inv(tokenOwner).adjust(branchB, {
      lines: [
        { variantId: variantId2, quantityDelta: -current, reason: 'DAMAGE', reasonText: 'drain' },
      ],
      idempotencyKey: `adj-${runId}-drain`,
    });
    expect(drain.status).toBe(201);
    expect(await onHand(branchB, variantId2)).toBe(0);

    // Negative attempt must be rejected (never below zero / below reserved).
    const neg = await inv(tokenOwner).adjust(branchB, {
      lines: [
        { variantId: variantId2, quantityDelta: -1, reason: 'DAMAGE', reasonText: 'too much' },
      ],
      idempotencyKey: `adj-${runId}-neg`,
    });
    expect(neg.status).toBe(400);
    expect(await onHand(branchB, variantId2)).toBe(0);
  });

  it('adjustments require a reason', async () => {
    const res = await inv(tokenOwner).adjust(branchA, {
      lines: [{ variantId, quantityDelta: 5, reason: 'CORRECTION' }],
      idempotencyKey: `adj-${runId}-noreason`,
    });
    expect(res.status).toBe(400);
  });

  // ------------------------------------------------------------- stocktake
  it('stocktake: snapshot → counts → submit → complete posts variance movements', async () => {
    // Move stock between snapshot and count to prove variance uses CURRENT qty.
    const create = await inv(tokenOwner).createStocktake(branchA, {
      idempotencyKey: `stk-${runId}-1`,
    });
    expect(create.status).toBe(201);
    const session = create.body;
    const stId = session.id;
    const line = session.lines.find((l: { variantId: string }) => l.variantId === variantId);
    expect(line).toBeTruthy();

    // Post an extra receipt AFTER snapshot — variance must reflect live stock.
    await inv(tokenOwner).receive(branchA, {
      lines: [{ variantId, quantity: 7 }],
      idempotencyKey: `rcpt-${runId}-post-snapshot`,
    });

    const counts = session.lines.map((l: { variantId: string; expectedQty: number }) => ({
      variantId: l.variantId,
      countedQuantity: l.expectedQty + (l.variantId === variantId ? 2 : 0),
    }));
    const counted = await inv(tokenOwner).stAction(stId, 'counts', { counts });
    expect(counted.status).toBe(200);
    const submitted = await inv(tokenOwner).stAction(stId, 'submit');
    expect(submitted.status).toBe(200);
    expect(submitted.body.status).toBe('pending_review');

    const before = await onHand(branchA, variantId);
    const completed = await inv(tokenOwner).stAction(stId, 'complete');
    expect(completed.status).toBe(200);
    expect(completed.body.status).toBe('completed');

    // Physical count was snapshot+2; live stock was snapshot+7 → correction -5.
    expect(await onHand(branchA, variantId)).toBe(before - 5);

    // Audit trail: STOCKTAKE movement + COUNT_VARIANCE adjustment exist.
    const mv = await prisma.stockMovement.findFirst({
      where: { businessId, referenceType: 'STOCKTAKE', referenceId: stId, variantId },
    });
    expect(mv).not.toBeNull();
    expect(Number(mv!.quantityDelta)).toBe(-5);
    const adj = await prisma.inventoryAdjustment.findFirst({
      where: { businessId, stocktakeSessionId: stId },
    });
    expect(adj?.reason).toBe('COUNT_VARIANCE');
  });

  it('stocktake rejects completion with uncounted lines', async () => {
    const create = await inv(tokenOwner).createStocktake(branchA, {
      idempotencyKey: `stk-${runId}-partial`,
    });
    const stId = create.body.id;
    // Submit counts for a variant that is NOT a session line — every real
    // line stays uncounted, so submit must fail validation.
    await inv(tokenOwner).stAction(stId, 'counts', {
      counts: [{ variantId: variantId2, countedQuantity: 0 }],
    });
    const submit = await inv(tokenOwner).stAction(stId, 'submit');
    expect(submit.status).toBe(400);
    await inv(tokenOwner).stAction(stId, 'cancel');
  });

  // ------------------------------------------------------------- transfers
  it('transfer lifecycle: approve → dispatch → partial receive → accounting', async () => {
    // Ensure source stock at branch A.
    await inv(tokenOwner).receive(branchA, {
      lines: [{ variantId: variantId2, quantity: 40 }],
      idempotencyKey: `rcpt-${runId}-trfseed`,
    });
    const srcBefore = await onHand(branchA, variantId2);
    const dstBefore = await onHand(branchB, variantId2);

    const create = await inv(tokenOwner).createTransfer({
      fromBranchId: branchA,
      toBranchId: branchB,
      lines: [{ variantId: variantId2, quantity: 20 }],
      idempotencyKey: `trf-${runId}-1`,
    });
    expect(create.status).toBe(201);
    const trId = create.body.id;

    // Dispatch before approval must fail.
    const earlyDispatch = await inv(tokenOwner).trAction(trId, 'dispatch');
    expect(earlyDispatch.status).toBe(409);

    await inv(tokenOwner).trAction(trId, 'approve');
    const dispatched = await inv(tokenOwner).trAction(trId, 'dispatch');
    expect(dispatched.status).toBe(200);
    expect(dispatched.body.status).toBe('in_transit');

    // Source decreased, destination in-transit increased, dest on-hand unchanged.
    expect(await onHand(branchA, variantId2)).toBe(srcBefore - 20);
    expect(await inTransit(branchB, variantId2)).toBe(20);
    expect(await onHand(branchB, variantId2)).toBe(dstBefore);

    // Partial receipt: 12 of 20, all accepted.
    const rec = await inv(tokenOwner).trAction(trId, 'receive', {
      lines: [
        { variantId: variantId2, quantityReceived: 12, quantityAccepted: 12, quantityRejected: 0 },
      ],
      idempotencyKey: `trfrcv-${runId}-1`,
    });
    expect(rec.status).toBe(200);
    expect(rec.body.status).toBe('in_transit'); // still PARTIALLY_RECEIVED → in_transit
    expect(await onHand(branchB, variantId2)).toBe(dstBefore + 12);
    expect(await inTransit(branchB, variantId2)).toBe(8);

    // Duplicate receive with same key → no double credit.
    const rec2 = await inv(tokenOwner).trAction(trId, 'receive', {
      lines: [
        { variantId: variantId2, quantityReceived: 12, quantityAccepted: 12, quantityRejected: 0 },
      ],
      idempotencyKey: `trfrcv-${runId}-1`,
    });
    expect(rec2.status).toBe(200);
    expect(await onHand(branchB, variantId2)).toBe(dstBefore + 12);

    // Final receipt of remaining 8 → RECEIVED.
    const rec3 = await inv(tokenOwner).trAction(trId, 'receive', {
      lines: [
        { variantId: variantId2, quantityReceived: 8, quantityAccepted: 8, quantityRejected: 0 },
      ],
      idempotencyKey: `trfrcv-${runId}-2`,
    });
    expect(rec3.status).toBe(200);
    expect(rec3.body.status).toBe('received');
    expect(await onHand(branchB, variantId2)).toBe(dstBefore + 20);
    expect(await inTransit(branchB, variantId2)).toBe(0);

    // Movements audit: TRANSFER_OUT at source, TRANSFER_IN at dest.
    const outMv = await prisma.stockMovement.count({
      where: {
        businessId,
        referenceType: 'STOCK_TRANSFER',
        referenceId: trId,
        type: 'TRANSFER_OUT',
      },
    });
    const inMv = await prisma.stockMovement.count({
      where: {
        businessId,
        referenceType: 'STOCK_TRANSFER',
        referenceId: trId,
        type: 'TRANSFER_IN',
        branchId: branchB,
      },
    });
    expect(outMv).toBe(1);
    expect(inMv).toBeGreaterThanOrEqual(1);
  });

  it('transfer with rejected quantities records a loss and only credits accepted', async () => {
    await inv(tokenOwner).receive(branchA, {
      lines: [{ variantId, quantity: 10 }],
      idempotencyKey: `rcpt-${runId}-trf2seed`,
    });
    const dstBefore = await onHand(branchB, variantId);
    const create = await inv(tokenOwner).createTransfer({
      fromBranchId: branchA,
      toBranchId: branchB,
      lines: [{ variantId, quantity: 5 }],
      idempotencyKey: `trf-${runId}-rej`,
    });
    const trId = create.body.id;
    await inv(tokenOwner).trAction(trId, 'approve');
    await inv(tokenOwner).trAction(trId, 'dispatch');
    const rec = await inv(tokenOwner).trAction(trId, 'receive', {
      lines: [{ variantId, quantityReceived: 5, quantityAccepted: 3, quantityRejected: 2 }],
      idempotencyKey: `trfrcv-${runId}-rej`,
    });
    expect(rec.status).toBe(200);
    expect(await onHand(branchB, variantId)).toBe(dstBefore + 3);
    expect(await inTransit(branchB, variantId)).toBe(0); // all 5 received, 2 rejected→loss

    const loss = await prisma.stockLossRecord.findFirst({
      where: { businessId, variantId, reason: { contains: 'rejected' } },
    });
    expect(loss).not.toBeNull();
    expect(Number(loss!.quantity)).toBe(2);
  });

  // ------------------------------------------------------------- expiry/quarantine
  it('expiry list, quarantine, release round-trip', async () => {
    const exp = await inv(tokenOwner).expiry('?withinDays=3650');
    expect(exp.status).toBe(200);
    const batch = exp.body.find((b: { batchNumber: string }) => b.batchNumber === `LOT-${runId}-1`);
    expect(batch).toBeTruthy();

    const q = await inv(tokenOwner).quarantine(branchA, batch.id, { reason: 'test quarantine' });
    expect(q.status).toBe(200);
    expect(q.body.status).toBe('QUARANTINED');

    const qBatch = await prisma.inventoryBatch.findUnique({ where: { id: batch.id } });
    expect(qBatch?.status).toBe('QUARANTINED');

    const r = await inv(tokenOwner).release(branchA, batch.id, { reason: 'cleared' });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('ACTIVE');

    // Double quarantine rejected.
    await inv(tokenOwner).quarantine(branchA, batch.id, {});
    const q2 = await inv(tokenOwner).quarantine(branchA, batch.id, {});
    expect(q2.status).toBe(400);
  });

  // ------------------------------------------------------------- permissions
  it('CASHIER is denied inventory reads and writes', async () => {
    expect((await inv(tokenCashier).balances()).status).toBe(403);
    expect(
      (
        await inv(tokenCashier).receive(branchA, {
          lines: [{ variantId, quantity: 1 }],
          idempotencyKey: 'x',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await inv(tokenCashier).createTransfer({
          fromBranchId: branchA,
          toBranchId: branchB,
          lines: [{ variantId, quantity: 1 }],
        })
      ).status,
    ).toBe(403);
  });

  it('Non-member cannot read balances or perform physical ops', async () => {
    const bal = await inv(tokenAdmin).balances();
    expect([403, 404]).toContain(bal.status);
    expect(
      (
        await inv(tokenAdmin).receive(branchA, {
          lines: [{ variantId, quantity: 1 }],
          idempotencyKey: `adm-${runId}`,
        })
      ).status,
    ).toBeGreaterThanOrEqual(403);
  });

  it('MANAGER is restricted to assigned branches', async () => {
    // Manager assigned to branchA only.
    expect((await inv(tokenManager).balances(branchA)).status).toBe(200);
    const balAll = await inv(tokenManager).balances();
    const ids = (balAll.body.items ?? []).map((b: { branchId: string }) => b.branchId);
    expect(ids).not.toContain(branchB);
    // Cannot operate on branchB.
    expect(
      (
        await inv(tokenManager).receive(branchB, {
          lines: [{ variantId, quantity: 1 }],
          idempotencyKey: `mgr-${runId}`,
        })
      ).status,
    ).toBe(403);
    // Can operate on branchA.
    expect(
      (
        await inv(tokenManager).receive(branchA, {
          lines: [{ variantId, quantity: 1 }],
          idempotencyKey: `mgr-ok-${runId}`,
        })
      ).status,
    ).toBe(201);
  });

  it('cross-business access is denied', async () => {
    // tokenOther owns otherBusinessId; give them a user in businessId? They
    // have no membership → all inventory endpoints must 403/404.
    const res = await api(tokenOther).get(`/api/v1/businesses/${businessId}/inventory/balances`);
    expect([403, 404]).toContain(res.status);
    // A member of business A only (MANAGER, no membership in business B)
    // cannot read business B's inventory.
    const res2 = await api(tokenManager).get(
      `/api/v1/businesses/${otherBusinessId}/inventory/balances`,
    );
    expect([403, 404]).toContain(res2.status);
    // Variant from business A cannot be received into business B.
    const brB2 = await prisma.branch.findFirstOrThrow({
      where: { businessId: otherBusinessId },
    });
    // tokenOwner IS owner of otherBusinessId (created it) — use a variant that
    // belongs to business A against business B's endpoint.
    const bad = await api(tokenOwner).post(
      `/api/v1/businesses/${otherBusinessId}/inventory/branches/${brB2.id}/receipts`,
      { lines: [{ variantId, quantity: 1 }], idempotencyKey: `x-${runId}` },
    );
    expect(bad.status).toBe(400);
  });
});
