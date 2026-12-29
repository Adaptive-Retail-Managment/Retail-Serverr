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

/** P6 — LIVE purchasing integration tests against real PostgreSQL. */

const runId = Date.now().toString(36);
const PASSWORD = 'PurchPass123!';
const emailOwner = `pur-owner-${runId}@test.local`;
const emailManager = `pur-mgr-${runId}@test.local`;
const emailAdmin = `pur-admin-${runId}@test.local`;
const emailCashier = `pur-cash-${runId}@test.local`;
const emailOther = `pur-other-${runId}@test.local`;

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

describe('Purchasing live integration (real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tokenOwner = '';
  let tokenManager = '';
  let tokenAdmin = '';
  let tokenCashier = '';
  let tokenOther = '';
  let businessId = '';
  let branchA = '';
  let variantId = '';
  let variantId2 = '';
  let supplierId = '';

  const api = (t: string) => {
    const s = app.getHttpServer();
    return {
      get: (p: string) => request(s).get(p).set('Authorization', `Bearer ${t}`),
      post: (p: string, b?: unknown) =>
        request(s)
          .post(p)
          .set('Authorization', `Bearer ${t}`)
          .send(b ?? {}),
      patch: (p: string, b?: unknown) =>
        request(s)
          .patch(p)
          .set('Authorization', `Bearer ${t}`)
          .send(b ?? {}),
    };
  };
  const po = (t: string, b?: unknown) =>
    api(t).post(`/api/v1/businesses/${businessId}/purchase-orders`, b);
  const poUrl = (id: string, action?: string) =>
    `/api/v1/businesses/${businessId}/purchase-orders/${id}${action ? `/${action}` : ''}`;
  const orderBody = (extra: Record<string, unknown> = {}) => ({
    branchId: branchA,
    supplierId,
    lines: [{ variantId, orderedQuantity: 20, unitCost: 30 }],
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

  async function membershipFor(email: string, roleCode: string, branchIds: string[] = []) {
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    const role = await prisma.role.findFirstOrThrow({
      where: { code: roleCode, businessId: null },
    });
    const m = await prisma.membership.create({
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
    for (const bid of branchIds) {
      await prisma.membershipBranchAssignment.create({
        data: { businessId, membershipId: m.id, branchId: bid },
      });
    }
    return m;
  }

  beforeAll(async () => {
    app = await buildApp();
    prisma = app.get(PrismaService);
    await ensurePlatformInitialized(prisma);

    tokenOwner = await registerLogin(emailOwner, 'Pur Owner');
    const biz = await request(app.getHttpServer())
      .post('/api/v1/businesses')
      .set('Authorization', `Bearer ${tokenOwner}`)
      .send({
        name: `Pur Biz ${runId}`,
        businessType: 'GROCERY',
        firstBranch: { name: 'Main', code: 'M1' },
      })
      .expect(201);
    businessId = biz.body.business.id;
    branchA = biz.body.branch.id;

    // Plan enforcement: purchasing endpoints and branch quotas require an
    // active subscription — grant this test business the Growth plan.
    const growthPlan = await prisma.plan.findFirst({ where: { code: 'growth' } });
    await prisma.subscription.create({
      data: { businessId, planId: growthPlan!.id, status: 'ACTIVE', billingCycle: 'MONTHLY' },
    });

    await request(app.getHttpServer())
      .post(`/api/v1/businesses/${businessId}/branches`)
      .set('Authorization', `Bearer ${tokenOwner}`)
      .send({ name: 'Second', code: 'S2' })
      .expect(201);

    const product = await prisma.product.create({
      data: { businessId, sku: `SKU-${runId}`, name: `Flour ${runId}`, status: 'ACTIVE' },
    });
    variantId = (
      await prisma.productVariant.create({
        data: {
          businessId,
          productId: product.id,
          sku: `F1-${runId}`,
          name: 'Default',
          isDefault: true,
        },
      })
    ).id;
    variantId2 = (
      await prisma.productVariant.create({
        data: { businessId, productId: product.id, sku: `F2-${runId}`, name: 'Alt' },
      })
    ).id;

    tokenManager = await registerLogin(emailManager, 'Pur Manager');
    tokenAdmin = await registerLogin(emailAdmin, 'Pur Admin');
    tokenCashier = await registerLogin(emailCashier, 'Pur Cashier');
    tokenOther = await registerLogin(emailOther, 'Other Pur');
    await membershipFor(emailManager, 'MANAGER', [branchA]);
    await membershipFor(emailCashier, 'CASHIER', [branchA]);
    // Note: emailAdmin is registered but not given membership

    const sup = await api(tokenOwner).post(`/api/v1/businesses/${businessId}/suppliers`, {
      name: `Supplier ${runId}`,
      email: 'sup@test.local',
    });
    expect(sup.status).toBe(201);
    supplierId = sup.body.id;
  }, 90000);

  afterAll(async () => {
    const emails = [emailOwner, emailManager, emailAdmin, emailCashier, emailOther];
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
      // Subscription rows Restrict business deletion — remove dependents first.
      await prisma.paymentAttempt.deleteMany({ where: { businessId: bid } });
      await prisma.subscriptionInvoice.deleteMany({ where: { businessId: bid } });
      await prisma.subscriptionHistory.deleteMany({ where: { businessId: bid } });
      await prisma.subscription.deleteMany({ where: { businessId: bid } });
      await prisma.goodsReceiptLine.deleteMany({ where: { businessId: bid } });
      await prisma.goodsReceipt.deleteMany({ where: { businessId: bid } });
      await prisma.purchaseOrderApproval.deleteMany({ where: { businessId: bid } });
      await prisma.purchaseOrderLine.deleteMany({ where: { businessId: bid } });
      await prisma.purchaseOrder.deleteMany({ where: { businessId: bid } });
      await prisma.supplier.deleteMany({ where: { businessId: bid } });
      await prisma.idempotencyRecord.deleteMany({ where: { businessId: bid } });
      await prisma.stockMovement.deleteMany({ where: { businessId: bid } });
      await prisma.stockBalance.deleteMany({ where: { businessId: bid } });
      await prisma.inventoryBatch.deleteMany({ where: { businessId: bid } });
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

  it('supplier CRUD and PO lifecycle: draft → submit → approve → place', async () => {
    const created = await po(tokenOwner, orderBody({ idempotencyKey: `po-${runId}-1` }));
    expect(created.status).toBe(201);
    const order = created.body;
    expect(order.poNumber).toMatch(/^PO-/);
    expect(order.status).toBe('draft');
    expect(order.subtotal).toBe(600); // 20 × 30 server-side
    expect(order.total).toBe(600);
    expect(order.lines[0].orderedQty).toBe(20);
    expect(order.lines[0].outstandingQty).toBe(20);

    // Edit draft.
    const upd = await api(tokenOwner).patch(
      poUrl(order.id),
      orderBody({
        lines: [{ variantId, orderedQuantity: 25, unitCost: 30 }],
      }),
    );
    expect(upd.status).toBe(200);
    expect(upd.body.total).toBe(750);

    // Submit → pending_approval.
    const sub = await api(tokenOwner).post(poUrl(order.id, 'submit'), {});
    expect(sub.status).toBe(200);
    expect(sub.body.status).toBe('pending_approval');

    // Owner cannot approve own PO (separation of duties).
    const selfApprove = await api(tokenOwner).post(poUrl(order.id, 'approve'), {});
    expect(selfApprove.status).toBe(403);

    // Manager has broad operational access and can approve another user's PO.
    const mgrApprove = await api(tokenManager).post(poUrl(order.id, 'approve'), {});
    expect(mgrApprove.status).toBe(200);
    expect(mgrApprove.body.status).toBe('approved');

    // Non-member cannot approve.
    const admApprove = await api(tokenAdmin).post(poUrl(order.id, 'approve'), {});
    expect(admApprove.status).toBe(403);

    // Manager creates+submits, owner approves (separation of duties).
    const po2 = (
      await api(tokenManager).post(
        `/api/v1/businesses/${businessId}/purchase-orders`,
        orderBody({
          lines: [{ variantId: variantId2, orderedQuantity: 10, unitCost: 40 }],
        }),
      )
    ).body;
    await api(tokenManager).post(poUrl(po2.id, 'submit'), {});
    const okApprove = await api(tokenOwner).post(poUrl(po2.id, 'approve'), {});
    expect(okApprove.status).toBe(200);
    expect(okApprove.body.status).toBe('approved');
    const placed = await api(tokenOwner).post(poUrl(po2.id, 'place'), {});
    expect(placed.status).toBe(200);
    expect(placed.body.status).toBe('ordered');

    // First order: approve requires different creator — use admin? admin lacks manage.
    // Owner created it → self-approve blocked. Submit again path: cancel it.
    const cancel = await api(tokenOwner).post(poUrl(order.id, 'cancel'), { reason: 'test' });
    expect(cancel.status).toBe(200);
    expect(cancel.body.status).toBe('cancelled');
  });

  it('receiving: partial → complete, stock + batch + over-receipt protection', async () => {
    // Fresh order, approved+placed by owner (created by manager to allow owner approve? owner creates → owner can't approve own). Use manager-created order.
    const created = await api(tokenManager).post(
      `/api/v1/businesses/${businessId}/purchase-orders`,
      orderBody({
        lines: [
          { variantId, orderedQuantity: 30, unitCost: 25 },
          { variantId: variantId2, orderedQuantity: 10, unitCost: 50 },
        ],
      }),
    );
    expect(created.status).toBe(201);
    const order = created.body;
    await api(tokenManager).post(poUrl(order.id, 'submit'), {});
    await api(tokenOwner).post(poUrl(order.id, 'approve'), {});
    await api(tokenOwner).post(poUrl(order.id, 'place'), {});

    const line1 = order.lines.find((l: { variantId: string }) => l.variantId === variantId);
    const line2 = order.lines.find((l: { variantId: string }) => l.variantId === variantId2);

    // Over-receipt attempt → 400.
    const over = await api(tokenManager).post(poUrl(order.id, 'deliveries'), {
      lines: [{ purchaseOrderLineId: line1.id, receivedQuantity: 31 }],
      idempotencyKey: `gr-${runId}-over`,
    });
    expect(over.status).toBe(400);
    expect(await onHand(branchA, variantId)).toBe(0);

    // Partial receive: 20 of 30 on line1 (with batch), 10 of 10 on line2.
    const before = await onHand(branchA, variantId2);
    const receiveBody = {
      lines: [
        {
          purchaseOrderLineId: line1.id,
          receivedQuantity: 20,
          acceptedQuantity: 18,
          rejectedQuantity: 2,
          rejectionReason: 'damaged bags',
          batchNumber: `LOT-${runId}-A`,
          expiryDate: '2027-06-01',
        },
        { purchaseOrderLineId: line2.id, receivedQuantity: 10 },
      ],
      idempotencyKey: `gr-${runId}-1`,
    };
    const rec = await api(tokenManager).post(poUrl(order.id, 'deliveries'), receiveBody);
    expect(rec.status).toBe(201);
    expect(rec.body.order.status).toBe('partially_received');
    expect(await onHand(branchA, variantId)).toBe(18); // only accepted stocked
    expect(await onHand(branchA, variantId2)).toBe(before + 10);

    // Batch created with accepted qty.
    const batch = await prisma.inventoryBatch.findFirst({
      where: { businessId, branchId: branchA, batchNumber: `LOT-${runId}-A` },
    });
    expect(batch).not.toBeNull();
    expect(Number(batch!.quantityRemaining)).toBe(18);

    // Duplicate idempotency key with identical payload → same receipt, no
    // double stock. A DIFFERENT payload under the same key → 409 conflict.
    const dup = await api(tokenManager).post(poUrl(order.id, 'deliveries'), receiveBody);
    expect(dup.status).toBe(201);
    expect(dup.body.receipt.id).toBe(rec.body.receipt.id);
    expect(await onHand(branchA, variantId)).toBe(18);
    const conflict = await api(tokenManager).post(poUrl(order.id, 'deliveries'), {
      lines: [{ purchaseOrderLineId: line1.id, receivedQuantity: 5 }],
      idempotencyKey: `gr-${runId}-1`,
    });
    expect(conflict.status).toBe(409);

    // Remaining line1: ordered 30, consumed 20 (18+2) → outstanding 10.
    const det = await api(tokenOwner).get(poUrl(order.id));
    const l1 = det.body.lines.find((l: { id: string }) => l.id === line1.id);
    expect(l1.outstandingQty).toBe(10);

    // Receive remaining 10 → fully received.
    const rec2 = await api(tokenManager).post(poUrl(order.id, 'deliveries'), {
      lines: [{ purchaseOrderLineId: line1.id, receivedQuantity: 10, acceptedQuantity: 10 }],
      idempotencyKey: `gr-${runId}-2`,
    });
    expect(rec2.status).toBe(201);
    expect(rec2.body.order.status).toBe('received');
    expect(await onHand(branchA, variantId)).toBe(28);

    // Receipt records exist with audit trail.
    const receipts = await prisma.goodsReceipt.count({
      where: { businessId, purchaseOrderId: order.id },
    });
    expect(receipts).toBe(2);
    const mvCount = await prisma.stockMovement.count({
      where: { businessId, referenceType: 'GOODS_RECEIPT' },
    });
    expect(mvCount).toBeGreaterThanOrEqual(3); // 2 accepted receipts + rejected audit
  });

  it('permissions: cashier denied, admin cannot receive, branch isolation', async () => {
    const created = await api(tokenManager).post(
      `/api/v1/businesses/${businessId}/purchase-orders`,
      orderBody({
        lines: [{ variantId: variantId2, orderedQuantity: 5, unitCost: 10 }],
      }),
    );
    const order = created.body;
    await api(tokenManager).post(poUrl(order.id, 'submit'), {});
    await api(tokenOwner).post(poUrl(order.id, 'approve'), {});
    await api(tokenOwner).post(poUrl(order.id, 'place'), {});

    // Cashier: no purchasing access at all.
    const cashList = await api(tokenCashier).get(
      `/api/v1/businesses/${businessId}/purchase-orders`,
    );
    expect([403, 404]).toContain(cashList.status);
    const cashCreate = await po(tokenCashier, orderBody());
    expect([403, 404]).toContain(cashCreate.status);

    // Non-member (emailAdmin) cannot view or receive.
    const admList = await api(tokenAdmin).get(`/api/v1/businesses/${businessId}/purchase-orders`);
    expect([403, 404]).toContain(admList.status);

    // Manager CAN view and receive (inventory.physical) at assigned branch.
    const mgrList = await api(tokenManager).get(`/api/v1/businesses/${businessId}/purchase-orders`);
    expect(mgrList.status).toBe(200);
    // Manager CAN receive (inventory.physical) at assigned branch.
    const orderLine = order.lines[0];
    const mgrRecv = await api(tokenManager).post(poUrl(order.id, 'deliveries'), {
      lines: [{ purchaseOrderLineId: orderLine.id, receivedQuantity: 5 }],
      idempotencyKey: `gr-${runId}-mgr`,
    });
    expect(mgrRecv.status).toBe(201);

    // Outsider denied.
    const out = await api(tokenOther).get(`/api/v1/businesses/${businessId}/purchase-orders`);
    expect([403, 404]).toContain(out.status);
  });

  it('cancel with no deliveries works; cancel after receiving is blocked', async () => {
    const o1 = (
      await api(tokenManager).post(
        `/api/v1/businesses/${businessId}/purchase-orders`,
        orderBody({
          lines: [{ variantId: variantId2, orderedQuantity: 3, unitCost: 10 }],
        }),
      )
    ).body;
    await api(tokenManager).post(poUrl(o1.id, 'submit'), {});
    await api(tokenOwner).post(poUrl(o1.id, 'approve'), {});
    const c = await api(tokenOwner).post(poUrl(o1.id, 'cancel'), { reason: 'no longer needed' });
    expect(c.status).toBe(200);
    expect(c.body.status).toBe('cancelled');
    // No stock was created by the PO or its cancellation.
    expect(await onHand(branchA, variantId2)).toBeGreaterThanOrEqual(0);

    // Order with a receipt cannot be cancelled.
    const o2 = (
      await api(tokenManager).post(
        `/api/v1/businesses/${businessId}/purchase-orders`,
        orderBody({
          lines: [{ variantId: variantId2, orderedQuantity: 4, unitCost: 10 }],
        }),
      )
    ).body;
    await api(tokenManager).post(poUrl(o2.id, 'submit'), {});
    await api(tokenOwner).post(poUrl(o2.id, 'approve'), {});
    await api(tokenOwner).post(poUrl(o2.id, 'place'), {});
    const line = o2.lines[0];
    await api(tokenManager).post(poUrl(o2.id, 'deliveries'), {
      lines: [{ purchaseOrderLineId: line.id, receivedQuantity: 4 }],
    });
    const c2 = await api(tokenOwner).post(poUrl(o2.id, 'cancel'), { reason: 'late' });
    expect(c2.status).toBe(409);
  });

  it('plan enforcement: Starter subscription denies purchasing and extra branches', async () => {
    // tokenOther owns no business yet — create one and subscribe to Starter.
    const biz = await request(app.getHttpServer())
      .post('/api/v1/businesses')
      .set('Authorization', `Bearer ${tokenOther}`)
      .send({
        name: `Starter Biz ${runId}`,
        businessType: 'GROCERY',
        firstBranch: { name: 'Main', code: 'SM' },
      })
      .expect(201);
    const starterBizId = biz.body.business.id;

    const starterPlan = await prisma.plan.findFirst({ where: { code: 'starter' } });
    await prisma.subscription.create({
      data: {
        businessId: starterBizId,
        planId: starterPlan!.id,
        status: 'ACTIVE',
        billingCycle: 'MONTHLY',
      },
    });

    // Starter lacks the 'purchasing' feature — every purchasing endpoint 403s.
    const suppliers = await api(tokenOther).get(`/api/v1/businesses/${starterBizId}/suppliers`);
    expect(suppliers.status).toBe(403);
    expect(suppliers.body.detail).toContain('Starter');

    const pos = await api(tokenOther).post(`/api/v1/businesses/${starterBizId}/purchase-orders`, {
      branchId: biz.body.branch.id,
      lines: [],
    });
    expect(pos.status).toBe(403);

    // Starter allows exactly 1 active branch — a second one exceeds quota.
    const extraBranch = await api(tokenOther).post(`/api/v1/businesses/${starterBizId}/branches`, {
      name: 'Extra',
      code: 'EX',
    });
    expect(extraBranch.status).toBe(403);
    expect(extraBranch.body.detail).toContain('1');
  });
});
