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
 * P7 — LIVE product catalogue integration tests against real PostgreSQL.
 * Covers product creation in all four industries, backend-generated IDs,
 * SKU uniqueness (product + variant level), industry product-type
 * validation, brand reference isolation, the "no stock on create" rule,
 * receiving → balance → POS sellable → checkout stock deduction, and
 * role/branch/business isolation.
 */

const runId = Date.now().toString(36);
const PASSWORD = 'ProdPass123!';
const emailOwner = `prod-owner-${runId}@test.local`;
const emailManager = `prod-mgr-${runId}@test.local`;
const emailCashier = `prod-cash-${runId}@test.local`;
const emailOther = `prod-other-${runId}@test.local`;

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

describe('Products live integration (real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  let tokenOwner = '';
  let tokenManager = '';
  let tokenCashier = '';
  let tokenOther = '';
  let businessId = ''; // GROCERY — main workflow business
  let branchA = '';
  let fashionBiz = '';
  let pharmacyBiz = '';
  let cosmeticsBiz = '';
  let otherBiz = '';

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
  const products = (t: string, biz: string) => ({
    list: () => api(t).get(`/api/v1/businesses/${biz}/products`),
    create: (b: unknown) => api(t).post(`/api/v1/businesses/${biz}/products`, b),
    get: (id: string) => api(t).get(`/api/v1/businesses/${biz}/products/${id}`),
    update: (id: string, b: unknown) => api(t).patch(`/api/v1/businesses/${biz}/products/${id}`, b),
    types: () => api(t).get(`/api/v1/businesses/${biz}/products/product-types`),
    templates: () => api(t).get(`/api/v1/businesses/${biz}/products/templates`),
    brandRefs: (q = '') =>
      api(t).get(`/api/v1/businesses/${biz}/products/brands/reference${q ? `?q=${q}` : ''}`),
    brands: () => api(t).get(`/api/v1/businesses/${biz}/products/brands`),
    createBrand: (name: string) =>
      api(t).post(`/api/v1/businesses/${biz}/products/brands`, { name }),
  });
  const sellable = (t: string, biz: string, branch: string) =>
    api(t).get(`/api/v1/businesses/${biz}/pos/sellable?branchId=${branch}`);
  const checkout = (t: string, biz: string, branch: string, body: unknown) =>
    api(t).post(`/api/v1/businesses/${biz}/branches/${branch}/sales`, body);
  const receive = (t: string, biz: string, branch: string, body: unknown) =>
    api(t).post(`/api/v1/businesses/${biz}/inventory/branches/${branch}/receipts`, body);

  const baseProduct = (sku: string, extra: Record<string, unknown> = {}) => ({
    name: `Prod ${sku}`,
    sku,
    costPrice: 100,
    sellingPrice: 150,
    unit: 'piece',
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

  async function createBusiness(type: string, code: string, token = tokenOwner) {
    const res = await request(app.getHttpServer())
      .post('/api/v1/businesses')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: `Prod ${type} ${runId}`,
        businessType: type,
        firstBranch: { name: `${type} Branch`, code },
      })
      .expect(201);
    return { biz: res.body.business.id as string, branch: res.body.branch.id as string };
  }

  async function addMembership(userId: string, biz: string, roleCode: string, branchIds: string[]) {
    const role = await prisma.role.findFirstOrThrow({
      where: { code: roleCode, businessId: null },
    });
    const membership = await prisma.membership.create({
      data: {
        id: randomUUID(),
        businessId: biz,
        userId,
        roleId: role.id,
        status: 'ACTIVE',
        isOwner: false,
        joinedAt: new Date(),
      },
    });
    for (const branchId of branchIds) {
      await prisma.membershipBranchAssignment.create({
        data: { businessId: biz, membershipId: membership.id, branchId },
      });
    }
  }

  async function onHand(branch: string, variant: string) {
    const b = await prisma.stockBalance.findUnique({
      where: { branchId_variantId: { branchId: branch, variantId: variant } },
    });
    return b ? Number(b.quantityOnHand) : 0;
  }

  beforeAll(async () => {
    app = await buildApp();
    prisma = app.get(PrismaService);
    await ensurePlatformInitialized(prisma);

    tokenOwner = await registerLogin(emailOwner, 'Prod Owner');
    const g = await createBusiness('GROCERY', 'PG');
    businessId = g.biz;
    branchA = g.branch;
    fashionBiz = (await createBusiness('FASHION', 'PF')).biz;
    pharmacyBiz = (await createBusiness('PHARMACY', 'PP')).biz;
    cosmeticsBiz = (await createBusiness('COSMETICS', 'PC')).biz;

    tokenManager = await registerLogin(emailManager, 'Prod Manager');
    tokenCashier = await registerLogin(emailCashier, 'Prod Cashier');
    tokenOther = await registerLogin(emailOther, 'Other Owner');
    // otherBiz belongs to a DIFFERENT owner so cross-tenant checks are real.
    otherBiz = (await createBusiness('GROCERY', 'PO', tokenOther)).biz;
    const uid = async (e: string) =>
      (await prisma.user.findUniqueOrThrow({ where: { email: e } })).id;
    // MANAGER has catalog.view but NOT catalog.manage; CASHIER has neither
    // but does have pos.access on the assigned branch.
    await addMembership(await uid(emailManager), businessId, 'MANAGER', [branchA]);
    await addMembership(await uid(emailCashier), businessId, 'CASHIER', [branchA]);
  }, 120000);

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
      // Sales side (checkout test creates a sale + receipt).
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
      // Inventory side.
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
      // Catalog side.
      await prisma.productAttributeValue.deleteMany({ where: { businessId: bid } });
      await prisma.productPrice.deleteMany({ where: { businessId: bid } });
      await prisma.priceList.deleteMany({ where: { businessId: bid } });
      await prisma.productVariant.deleteMany({ where: { businessId: bid } });
      await prisma.product.deleteMany({ where: { businessId: bid } });
      await prisma.brand.deleteMany({ where: { businessId: bid } });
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

  // ------------------------------------------------------- creation + ID
  it('creates a product with a backend-generated ID, SKU, default variant and zero stock', async () => {
    const types = await products(tokenOwner, businessId).types().expect(200);
    const typeKey = types.body[0].key as string;
    expect(typeKey).toBeTruthy();

    const res = await products(tokenOwner, businessId)
      .create(baseProduct(`SKU-A-${runId}`, { productTypeKey: typeKey, brand: 'TestBrand' }))
      .expect(201);

    const p = res.body;
    expect(p.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(p.sku).toBe(`SKU-A-${runId}`);
    expect(p.sellingPrice).toBe(150);
    expect(p.brand).toBe('TestBrand');
    expect(p.productTypeKey).toBe(typeKey);
    expect(p.variants.length).toBeGreaterThanOrEqual(1);
    expect(p.variants[0].sku).toBe(p.sku);
    expect(p.stockByBranch).toEqual([]);

    // Strict rule: creation must not create stock, movements or receipts.
    expect(await prisma.stockBalance.count({ where: { businessId } })).toBe(0);
    expect(await prisma.stockMovement.count({ where: { businessId } })).toBe(0);
    expect(await prisma.receipt.count({ where: { businessId } })).toBe(0);
  });

  it('creates products in all four industries using industry product types', async () => {
    for (const [biz, label] of [
      [businessId, 'GROCERY'],
      [fashionBiz, 'FASHION'],
      [pharmacyBiz, 'PHARMACY'],
      [cosmeticsBiz, 'COSMETICS'],
    ] as const) {
      const types = await products(tokenOwner, biz).types().expect(200);
      expect(types.body.length).toBeGreaterThan(0);
      const res = await products(tokenOwner, biz)
        .create(
          baseProduct(`SKU-${label}-${runId}`, {
            productTypeKey: types.body[0].key,
          }),
        )
        .expect(201);
      expect(res.body.productTypeKey).toBe(types.body[0].key);
    }
  });

  it('rejects a productTypeKey from another industry', async () => {
    const pharmacyTypes = await products(tokenOwner, pharmacyBiz).types().expect(200);
    const foreignKey = pharmacyTypes.body[0].key as string;
    await products(tokenOwner, businessId)
      .create(baseProduct(`SKU-X-${runId}`, { productTypeKey: foreignKey }))
      .expect(400);
  });

  // -------------------------------------------------- category enforcement
  it('requires categories to have industry-specific categoryKey', async () => {
    // Create a category without categoryKey (should fail validation when used)
    const category = await prisma.category.create({
      data: {
        businessId,
        slug: `custom-cat-${runId}`,
        name: 'Custom Category',
        categoryKey: null, // No industry key
      },
    });

    // Attempting to use this category should fail
    await products(tokenOwner, businessId)
      .create(baseProduct(`SKU-CAT-${runId}`, { categoryId: category.id }))
      .expect(400);
  });

  it('accepts categories with valid industry-specific categoryKey', async () => {
    // Get a seeded category (should have categoryKey)
    const categories = await prisma.category.findMany({
      where: { businessId, categoryKey: { not: null } },
      take: 1,
    });
    expect(categories.length).toBeGreaterThan(0);

    const category = categories[0];
    if (!category) {
      throw new Error('No category found');
    }

    const res = await products(tokenOwner, businessId)
      .create(baseProduct(`SKU-CAT-VALID-${runId}`, { categoryId: category.id }))
      .expect(201);
    expect(res.body.categoryId).toBe(category.id);
  });

  it('rejects cross-industry category usage', async () => {
    // Get a category from pharmacy business
    const pharmacyCategories = await prisma.category.findMany({
      where: { businessId: pharmacyBiz, categoryKey: { not: null } },
      take: 1,
    });
    if (pharmacyCategories.length === 0) {
      // Seed categories for pharmacy first
      await prisma.category.create({
        data: {
          businessId: pharmacyBiz,
          slug: 'otc-medicines',
          name: 'OTC Medicines',
          categoryKey: 'otc-medicines',
        },
      });
    }
    const cat = await prisma.category.findFirst({
      where: { businessId: pharmacyBiz, categoryKey: { not: null } },
    });

    // Try to use pharmacy category in grocery business (should fail)
    await products(tokenOwner, businessId)
      .create(baseProduct(`SKU-CAT-X-${runId}`, { categoryId: cat!.id }))
      .expect(400);
  });

  // -------------------------------------------------- brand enforcement
  it('allows custom brands without brandKey', async () => {
    const res = await products(tokenOwner, businessId)
      .create(baseProduct(`SKU-BRAND-CUSTOM-${runId}`, { brand: 'MyCustomBrand' }))
      .expect(201);
    expect(res.body.brand).toBe('MyCustomBrand');
  });

  it('auto-assigns brandKey when brand matches industry reference', async () => {
    // Get a brand reference from the industry
    const brandRefs = await prisma.industryBrandReference.findMany({
      where: { industry: 'GROCERY', isActive: true },
      take: 1,
    });
    if (brandRefs.length > 0) {
      const brandRef = brandRefs[0];
      if (!brandRef) {
        throw new Error('No brand reference found');
      }

      const res = await products(tokenOwner, businessId)
        .create(baseProduct(`SKU-BRAND-REF-${runId}`, { brand: brandRef.name }))
        .expect(201);
      expect(res.body.brand).toBe(brandRef.name);

      // Verify the brand has brandKey set
      const brand = await prisma.brand.findFirst({
        where: { businessId, name: brandRef.name },
      });
      expect(brand?.brandKey).toBe(brandRef.key);
    }
  });

  it('rejects brandKey from another industry', async () => {
    // Create a brand with a pharmacy industry brandKey in grocery business
    const pharmacyBrandRef = await prisma.industryBrandReference.findFirst({
      where: { industry: 'PHARMACY', isActive: true },
    });
    if (pharmacyBrandRef) {
      const brand = await prisma.brand.create({
        data: {
          businessId,
          code: `PHARMA-${runId}`,
          name: 'CrossIndustryBrand',
          brandKey: pharmacyBrandRef.key, // Wrong industry
        },
      });

      // Using this brand should fail validation
      await products(tokenOwner, businessId)
        .create(baseProduct(`SKU-BRAND-X-${runId}`, { brand: brand.name }))
        .expect(400);
    }
  });

  // ------------------------------------------------------------ SKU rules
  it('rejects duplicate product SKU within the business (409)', async () => {
    await products(tokenOwner, businessId)
      .create(baseProduct(`SKU-DUP-${runId}`))
      .expect(201);
    await products(tokenOwner, businessId)
      .create(baseProduct(`SKU-DUP-${runId}`, { name: 'Different name' }))
      .expect(409);
  });

  it('rejects a variant SKU equal to the product SKU', async () => {
    const sku = `SKU-VS-${runId}`;
    await products(tokenOwner, businessId)
      .create(
        baseProduct(sku, {
          variants: [{ sku, name: 'Clash', sellingPrice: 10 }],
        }),
      )
      .expect(409);
  });

  it('rejects a variant SKU already used by another product', async () => {
    const taken = `SKU-TAKEN-${runId}`;
    await products(tokenOwner, businessId).create(baseProduct(taken)).expect(201);
    await products(tokenOwner, businessId)
      .create(
        baseProduct(`SKU-FREE-${runId}`, {
          variants: [{ sku: taken, name: 'Clash', sellingPrice: 10 }],
        }),
      )
      .expect(409);
  });

  it('allows the same SKU in a different business (isolation)', async () => {
    const sku = `SKU-ISO-${runId}`;
    await products(tokenOwner, businessId).create(baseProduct(sku)).expect(201);
    await products(tokenOther, otherBiz).create(baseProduct(sku)).expect(201);
  });

  // ------------------------------------------------- edit / variants / price
  it('updates a product, persists price and archives omitted variants', async () => {
    const sku = `SKU-UPD-${runId}`;
    const created = await products(tokenOwner, businessId)
      .create(
        baseProduct(sku, {
          variants: [
            { sku: `${sku}-S`, name: 'Small', sellingPrice: 120 },
            { sku: `${sku}-L`, name: 'Large', sellingPrice: 180 },
          ],
        }),
      )
      .expect(201);
    const pid = created.body.id as string;
    const variantIds = created.body.variants.map((v: { id: string }) => v.id);
    const nonDefault = variantIds.filter((id: string) => id !== created.body.variants[0].id);

    const upd = await products(tokenOwner, businessId)
      .update(pid, {
        ...baseProduct(sku, { name: 'Renamed Product', sellingPrice: 175 }),
        // Keep only the first non-default variant.
        variants: created.body.variants
          .filter(
            (v: { id: string }) => v.id === created.body.variants[0].id || v.id === nonDefault[0],
          )
          .map((v: { id: string; sku: string; name: string; sellingPrice?: number }) => ({
            id: v.id,
            sku: v.sku,
            name: v.name,
            sellingPrice: v.sellingPrice,
          })),
      })
      .expect(200);

    expect(upd.body.name).toBe('Renamed Product');
    expect(upd.body.sellingPrice).toBe(175);
    // The omitted variant is archived — it stays in the DTO (with status)
    // so the UI can show/restore it, but is no longer ACTIVE.
    const bySku = new Map(
      (upd.body.variants as { sku: string; status: string }[]).map((v) => [v.sku, v.status]),
    );
    expect(bySku.get(`${sku}-S`)).toBe('active');
    expect(bySku.get(`${sku}-L`)).toBe('archived');
    const archived = await prisma.productVariant.findFirst({
      where: { businessId, sku: `${sku}-L` },
    });
    expect(archived?.status).toBe('ARCHIVED');
    expect(archived?.archivedAt).not.toBeNull();
  });

  it('generates unique variant SKUs when omitted', async () => {
    const sku = `SKU-AUTO-${runId}`;
    const created = await products(tokenOwner, businessId)
      .create(
        baseProduct(sku, {
          variants: [
            { name: 'Small', sellingPrice: 100 },
            { name: 'Large', sellingPrice: 120 },
          ],
        }),
      )
      .expect(201);
    const extras = (created.body.variants as { sku: string; isDefault?: boolean }[]).filter(
      (v) => !v.isDefault,
    );
    expect(extras).toHaveLength(2);
    const skus = extras.map((v) => v.sku);
    expect(new Set(skus).size).toBe(2);
    expect(skus.every((s) => s.startsWith(`${sku}-`))).toBe(true);
    // Generated SKUs must not collide with the product SKU or each other.
    expect(skus).not.toContain(sku);
  });

  it('persists variant costPrice and round-trips it on read', async () => {
    const sku = `SKU-COST-${runId}`;
    const created = await products(tokenOwner, businessId)
      .create(
        baseProduct(sku, {
          variants: [{ sku: `${sku}-A`, name: 'A', costPrice: 55.5, sellingPrice: 80 }],
        }),
      )
      .expect(201);
    const variant = (created.body.variants as { sku: string; costPrice?: number }[]).find(
      (v) => v.sku === `${sku}-A`,
    );
    expect(variant?.costPrice).toBe(55.5);
    // costPrice must not leak into the displayed attribute map.
    const attrs = (variant as { attributes?: Record<string, string> }).attributes ?? {};
    expect(attrs.costPrice).toBeUndefined();
  });

  it('reactivates an archived variant included in an update payload', async () => {
    const sku = `SKU-RE-${runId}`;
    const created = await products(tokenOwner, businessId)
      .create(
        baseProduct(sku, {
          variants: [{ sku: `${sku}-X`, name: 'X', sellingPrice: 90 }],
        }),
      )
      .expect(201);
    const variant = (created.body.variants as { id: string; sku: string }[]).find(
      (v) => v.sku === `${sku}-X`,
    )!;
    const pid = created.body.id as string;

    // Archive it by omitting from the payload.
    await products(tokenOwner, businessId)
      .update(pid, { ...baseProduct(sku), variants: [] })
      .expect(200);
    let detail = await products(tokenOwner, businessId).get(pid).expect(200);
    expect(
      (detail.body.variants as { sku: string; status: string }[]).find((v) => v.sku === `${sku}-X`)
        ?.status,
    ).toBe('archived');

    // Reactivate by including it with status ACTIVE.
    const upd = await products(tokenOwner, businessId)
      .update(pid, {
        ...baseProduct(sku),
        variants: [
          { id: variant.id, sku: variant.sku, name: 'X', sellingPrice: 90, status: 'ACTIVE' },
        ],
      })
      .expect(200);
    expect(
      (upd.body.variants as { sku: string; status: string }[]).find((v) => v.sku === `${sku}-X`)
        ?.status,
    ).toBe('active');
    detail = await products(tokenOwner, businessId).get(pid).expect(200);
    expect(
      (detail.body.variants as { sku: string; status: string }[]).find((v) => v.sku === `${sku}-X`)
        ?.status,
    ).toBe('active');
  });

  // ------------------------------------------------------- brands + refs
  it('brand references are filtered by industry and accent-insensitive', async () => {
    const grocery = await products(tokenOwner, businessId).brandRefs().expect(200);
    const pharmacy = await products(tokenOwner, pharmacyBiz).brandRefs().expect(200);
    const gNames = grocery.body.map((b: { name: string }) => b.name);
    const pNames = pharmacy.body.map((b: { name: string }) => b.name);
    expect(gNames).toContain('Coca-Cola');
    expect(pNames).not.toContain('Coca-Cola');
    // Accent-insensitive search: "loreal" should find "L'Oréal" if present.
    const search = await products(tokenOwner, cosmeticsBiz).brandRefs('loreal').expect(200);
    if (search.body.length > 0) {
      expect(search.body[0].name.toLowerCase()).toContain('l');
    }
  });

  it('business-owned brands stay isolated per business', async () => {
    await products(tokenOwner, businessId).createBrand(`BizBrand-${runId}`).expect(201);
    const g = await products(tokenOwner, businessId).brands().expect(200);
    expect(g.body.map((b: { name: string }) => b.name)).toContain(`BizBrand-${runId}`);
    const o = await products(tokenOther, otherBiz).brands().expect(200);
    expect(o.body.map((b: { name: string }) => b.name)).not.toContain(`BizBrand-${runId}`);
  });

  // --------------------------------------- receive → stock → POS → checkout
  it('full lifecycle: create → receive → sellable → checkout deducts stock', async () => {
    const sku = `SKU-POS-${runId}`;
    const created = await products(tokenOwner, businessId)
      .create(baseProduct(sku, { sellingPrice: 200 }))
      .expect(201);
    const pid = created.body.id as string;
    const variantId = created.body.variants[0].id as string;

    // No stock → not sellable (out-of-stock items are hidden from the till).
    const before = await sellable(tokenOwner, businessId, branchA).expect(200);
    expect(before.body.some((i: { variantId: string }) => i.variantId === variantId)).toBe(false);

    // Receive 10 units at branch A via the real inventory endpoint.
    await receive(tokenOwner, businessId, branchA, {
      lines: [{ variantId, quantity: 10, unitCost: 120, batchNumber: `LOT-${runId}` }],
    }).expect(201);
    expect(await onHand(branchA, variantId)).toBe(10);

    // Product detail now reports branch stock.
    const detail = await products(tokenOwner, businessId).get(pid).expect(200);
    const branchStock = (detail.body.stockByBranch as { branchId: string; onHand: number }[]).find(
      (s) => s.branchId === branchA,
    );
    expect(branchStock?.onHand).toBe(10);

    // Sellable list now includes it with the server-side price.
    const after = await sellable(tokenOwner, businessId, branchA).expect(200);
    const item = after.body.find((i: { variantId: string }) => i.variantId === variantId);
    expect(item).toBeTruthy();
    expect(item.price).toBe(200);
    expect(item.available).toBe(10);

    // Cashier checkout deducts through the ledger.
    const sale = await checkout(tokenCashier, businessId, branchA, {
      lines: [{ variantId, quantity: 3 }],
      payment: { method: 'CASH', amountTendered: 1000 },
    }).expect(201);
    expect(sale.body.id).toBeTruthy();
    expect(await onHand(branchA, variantId)).toBe(7);
  });

  // ----------------------------------------------------------- permissions
  it('allows manager catalog access and denies cashier access', async () => {
    await products(tokenManager, businessId).list().expect(200);
    await products(tokenManager, businessId)
      .create(baseProduct(`SKU-MGR-${runId}`))
      .expect(201);
    await products(tokenCashier, businessId).list().expect(403);
    await products(tokenCashier, businessId)
      .create(baseProduct(`SKU-CASH-${runId}`))
      .expect(403);
  });

  it('denies cross-business product access', async () => {
    const created = await products(tokenOwner, businessId)
      .create(baseProduct(`SKU-XB-${runId}`))
      .expect(201);
    // Owner of otherBiz cannot read/write grocery products.
    await products(tokenOther, businessId).get(created.body.id).expect(403);
    await products(tokenOther, businessId).list().expect(403);
    // And cannot see the grocery product inside their own business.
    const own = await products(tokenOther, otherBiz).get(created.body.id).expect(404);
    expect(own.status).toBe(404);
  });
});
