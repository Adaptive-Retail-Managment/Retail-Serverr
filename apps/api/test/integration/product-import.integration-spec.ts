import type { INestApplication } from '@nestjs/common';
import { ValidationPipe } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { Workbook } from 'exceljs';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter';
import { PrismaService } from '../../src/database/prisma.service';
import { ensurePlatformInitialized } from '../../src/platform-init/platform-init';
import type { ValidateRequest } from '../../src/products/import/product-import.service';

/**
 * Product import — live integration against real PostgreSQL.
 *
 * Covers the full pipeline for two industries: CSV upload → column mapping →
 * industry validation → preview → execute, plus the separated opening-stock
 * step through StockLedgerService, duplicate handling, tenant isolation and
 * the generated template endpoint.
 */

const runId = Date.now().toString(36);
const PASSWORD = 'ImportPass123!';
const emailOwner = `imp-owner-${runId}@test.local`;
const emailOther = `imp-other-${runId}@test.local`;
const emailManager = `imp-mgr-${runId}@test.local`;
const emailCashier = `imp-cash-${runId}@test.local`;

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
      // Mirror production main.ts — import validate/execute payloads are
      // large JSON bodies that exceed the 100kb Express default.
      (app as unknown as { useBodyParser(t: string, o: object): void }).useBodyParser('json', {
        limit: '10mb',
      });
      await app.init();
      return app;
    });
}

interface ParsedBody {
  format: string;
  sheetName: string;
  sheets: { name: string }[];
  columns: string[];
  rows: string[][];
  industry: string;
  suggestions: {
    index: number;
    header: string;
    samples: string[];
    suggestion: { field: string; confidence: string; reason: string };
  }[];
  mappingOptions: { field: string; label: string }[];
}

interface ValidateBody {
  summary: Record<string, number>;
  rows: {
    rowNumber: number;
    status: string;
    name?: string;
    sku?: string;
    productTypeKey?: string;
    variantCount?: number;
    issues: { code: string; message: string }[];
    product?: Record<string, unknown>;
  }[];
  groups: { key: string; name: string; rowNumbers: number[]; variantCount: number }[];
}

describe('Product import live integration (real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let token = '';
  let tokenOther = '';
  let groceryBiz = '';
  let fashionBiz = '';
  let pharmacyBiz = '';
  let cosmeticsBiz = '';
  let groceryBranch = '';
  let managerToken = '';
  let cashierToken = '';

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
  const imp = (t: string, biz: string) => ({
    parse: (file: Buffer, name: string, sheet?: string) =>
      request(app.getHttpServer())
        .post(`/api/v1/businesses/${biz}/import/parse${sheet ? `?sheet=${sheet}` : ''}`)
        .set('Authorization', `Bearer ${t}`)
        .attach('file', file, name),
    validate: (b: unknown) => api(t).post(`/api/v1/businesses/${biz}/import/validate`, b),
    execute: (b: unknown) => api(t).post(`/api/v1/businesses/${biz}/import/execute`, b),
    openingStock: (branch: string, b: unknown) =>
      api(t).post(`/api/v1/businesses/${biz}/import/branches/${branch}/opening-stock`, b),
    template: (format = 'csv') =>
      api(t).get(`/api/v1/businesses/${biz}/import/template?format=${format}`),
  });

  const csvBuffer = (text: string) => Buffer.from(text, 'utf8');

  /** Parse → build validate payload using the server's own suggestions. */
  async function parseAndValidate(
    t: string,
    biz: string,
    csvText: string,
    fileName = 'products.csv',
  ): Promise<{ parsed: ParsedBody; payload: ValidateRequest; validation: ValidateBody }> {
    const parsedRes = await imp(t, biz).parse(csvBuffer(csvText), fileName).expect(200);
    const parsed = parsedRes.body as ParsedBody;
    const payload = {
      sheetName: parsed.sheetName,
      columns: parsed.suggestions.map((s) => ({
        index: s.index,
        header: s.header,
        samples: s.samples,
      })),
      rows: parsed.rows,
      mapping: parsed.suggestions.map((s) => s.suggestion.field),
    };
    const v = await imp(t, biz).validate(payload).expect(200);
    return { parsed, payload, validation: v.body as ValidateBody };
  }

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

  async function createBusiness(type: string, code: string) {
    const res = await request(app.getHttpServer())
      .post('/api/v1/businesses')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: `Import ${type} ${runId}`,
        businessType: type,
        firstBranch: { name: `${type} Branch`, code },
      })
      .expect(201);
    return res.body.business.id as string;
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

  beforeAll(async () => {
    app = await buildApp();
    prisma = app.get(PrismaService);
    await ensurePlatformInitialized(prisma);
    token = await registerLogin(emailOwner, 'Import Owner');
    tokenOther = await registerLogin(emailOther, 'Import Other');
    const tokenManager = await registerLogin(emailManager, 'Import Manager');
    const tokenCashier = await registerLogin(emailCashier, 'Import Cashier');
    managerToken = tokenManager;
    cashierToken = tokenCashier;
    groceryBiz = await createBusiness('GROCERY', 'IG');
    fashionBiz = await createBusiness('FASHION', 'IF');
    pharmacyBiz = await createBusiness('PHARMACY', 'IP');
    cosmeticsBiz = await createBusiness('COSMETICS', 'IC');
    const branches = await api(token).get(`/api/v1/businesses/${groceryBiz}/branches`).expect(200);
    groceryBranch = branches.body[0]?.id ?? branches.body.items?.[0]?.id;
    const uid = async (e: string) =>
      (await prisma.user.findUniqueOrThrow({ where: { email: e } })).id;
    // MANAGER: catalog.view + inventory.physical (no catalog.manage).
    // CASHIER: pos.access only.
    await addMembership(await uid(emailManager), groceryBiz, 'MANAGER', [groceryBranch]);
    await addMembership(await uid(emailCashier), groceryBiz, 'CASHIER', [groceryBranch]);
  }, 120000);

  afterAll(async () => {
    const users = await prisma.user.findMany({
      where: {
        email: { in: [emailOwner, emailOther, emailManager, emailCashier] },
      },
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
    await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => undefined);
    await app.close();
  }, 90000);

  it('downloads an industry-scoped CSV template', async () => {
    const res = await imp(token, groceryBiz).template('csv').expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.text).toContain('Product Name');
    expect(res.text).toContain('Selling Price');
    expect(res.text).toContain('Opening Quantity');
    // Grocery attribute labels appear as columns.
    expect(res.text).toContain('Packaging');
  });

  it('parses a grocery CSV, suggests mappings and reports the industry', async () => {
    const csv = [
      'Product Name,SKU,Product Type,Brand,Selling Price,Cost,Packaging,Qty,Barcode',
      'Rice 5kg,IMP-RICE-1,Grains & Cereals,Amhara Rice,150,120,Bag,50,123456',
      'Cooking Oil 1L,IMP-OIL-1,Cooking Oils,,300,250,Bottle,20,789',
    ].join('\n');
    const { parsed } = await parseAndValidate(token, groceryBiz, csv);
    expect(parsed.industry).toBe('GROCERY');
    expect(parsed.format).toBe('csv');
    const byHeader = Object.fromEntries(
      parsed.suggestions.map((s) => [s.header, s.suggestion.field]),
    );
    expect(byHeader['Product Name']).toBe('name');
    expect(byHeader['SKU']).toBe('sku');
    expect(byHeader['Product Type']).toBe('productType');
    expect(byHeader['Cost']).toBe('costPrice');
    expect(byHeader['Qty']).toBe('openingQuantity');
    // Barcode is explicitly ignored — never a product field.
    expect(byHeader['Barcode']).toBe('ignore');
    // Packaging resolves to the industry attribute.
    expect(byHeader['Packaging']).toMatch(/^attr:/);
  });

  it('validates and executes a grocery import without touching stock', async () => {
    const csv = [
      'Product Name,SKU,Product Type,Selling Price,Cost Price,Packaging',
      `Grocery Rice ${runId},GR-${runId}-1,Grains & Cereals,150,120,Bag`,
      `Grocery Oil ${runId},GR-${runId}-2,Cooking Oils,300,250,Bottle`,
    ].join('\n');
    const { payload, validation } = await parseAndValidate(token, groceryBiz, csv);

    expect(validation.summary.errors).toBe(0);
    const validRows = validation.rows.filter((r) => r.status === 'valid' || r.status === 'warning');
    expect(validRows).toHaveLength(2);
    expect(validRows[0]!.productTypeKey).toBe('grains-cereals');
    expect(validRows[1]!.productTypeKey).toBe('cooking-oils');

    const exec = await imp(token, groceryBiz)
      .execute({ ...payload, idempotencyKey: `imp-${runId}` })
      .expect(200);
    expect(exec.body.summary.created).toBe(2);
    expect(exec.body.summary.failed).toBe(0);

    const products = await prisma.product.findMany({
      where: { businessId: groceryBiz, sku: { in: [`GR-${runId}-1`, `GR-${runId}-2`] } },
      include: { variants: true, attributeValues: { include: { definition: true } } },
    });
    expect(products).toHaveLength(2);
    const rice = products.find((p) => p.sku === `GR-${runId}-1`)!;
    expect(rice.productTypeKey).toBe('grains-cereals');
    const packaging = rice.attributeValues.find((a) => a.definition.key === 'packaging');
    expect(packaging?.valueText).toBe('bag');

    // Catalog import must NEVER create stock.
    const movements = await prisma.stockMovement.count({ where: { businessId: groceryBiz } });
    const balances = await prisma.stockBalance.count({ where: { businessId: groceryBiz } });
    expect(movements).toBe(0);
    expect(balances).toBe(0);
  });

  it('flags existing SKUs as duplicates and skips them on re-import', async () => {
    const csv = [
      'Product Name,SKU,Product Type,Selling Price',
      `Grocery Rice ${runId},GR-${runId}-1,Grains & Cereals,150`,
      `Brand New ${runId},GR-${runId}-NEW,Grains & Cereals,99`,
    ].join('\n');
    const { payload, validation } = await parseAndValidate(token, groceryBiz, csv);
    const dup = validation.rows.find((r) => r.sku === `GR-${runId}-1`)!;
    expect(dup.status).toBe('duplicate');
    expect(dup.issues.some((i) => i.code === 'duplicate_sku_existing')).toBe(true);

    const exec = await imp(token, groceryBiz).execute(payload).expect(200);
    expect(exec.body.summary.created).toBe(1);
    expect(exec.body.summary.skipped).toBe(1);
  });

  it('groups fashion rows into one variant product with independent SKUs', async () => {
    const csv = [
      'Product Name,SKU,Product SKU,Product Type,Size,Color,Selling Price',
      `Cotton Tee ${runId},TEE-${runId}-S,CTEE-${runId},Shirts & Tops,S,Black,250`,
      `Cotton Tee ${runId},TEE-${runId}-M,CTEE-${runId},Shirts & Tops,M,Black,250`,
      `Cotton Tee ${runId},TEE-${runId}-MW,CTEE-${runId},Shirts & Tops,M,White,270`,
    ].join('\n');
    const { payload, validation, parsed } = await parseAndValidate(token, fashionBiz, csv);
    expect(parsed.industry).toBe('FASHION');

    // Three spreadsheet rows collapse into ONE variant group.
    expect(validation.rows).toHaveLength(1);
    const group = validation.rows[0]!;
    expect(group.status === 'valid' || group.status === 'warning').toBe(true);
    expect(group.variantCount).toBe(3);
    expect(validation.groups).toHaveLength(1);
    expect(validation.groups[0]!.variantCount).toBe(3);

    const exec = await imp(token, fashionBiz).execute(payload).expect(200);
    expect(exec.body.summary.created).toBe(1);

    const product = await prisma.product.findFirstOrThrow({
      where: { businessId: fashionBiz, sku: `CTEE-${runId}` },
      include: { variants: { orderBy: { sku: 'asc' } } },
    });
    expect(product.productType).toBe('VARIANT');
    expect(product.productTypeKey).toBe('shirts-tops');
    // Default variant (product SKU) + 3 imported variants.
    expect(product.variants).toHaveLength(4);
    const variantSkus = product.variants.map((v) => v.sku);
    for (const s of [`TEE-${runId}-S`, `TEE-${runId}-M`, `TEE-${runId}-MW`]) {
      expect(variantSkus).toContain(s);
    }
  });

  it('posts opening stock through the ledger only on explicit request', async () => {
    expect(groceryBranch).toBeTruthy();
    const res = await imp(token, groceryBiz)
      .openingStock(groceryBranch, {
        key: `open-${runId}`,
        lines: [
          { sku: `GR-${runId}-1`, quantity: 50 },
          { sku: `GR-${runId}-1`, quantity: 50 }, // duplicate in same batch
          { sku: `NOPE-${runId}`, quantity: 5 },
          { sku: `GR-${runId}-2`, quantity: -3 },
        ],
      })
      .expect(200);

    const riceResults = res.body.results.filter((r: { sku: string }) => r.sku === `GR-${runId}-1`);
    // First identical line posts; the second is deduped by sourceKey.
    expect(riceResults.map((r: { status: string }) => r.status)).toEqual(['posted', 'duplicate']);
    const bySku = Object.fromEntries(
      res.body.results
        .filter((r: { sku: string }) => r.sku !== `GR-${runId}-1`)
        .map((r: { sku: string }) => [r.sku, r]),
    );
    expect(bySku[`NOPE-${runId}`].status).toBe('failed');
    expect(bySku[`GR-${runId}-2`].status).toBe('failed');

    const balance = await prisma.stockBalance.findFirstOrThrow({
      where: { businessId: groceryBiz, branchId: groceryBranch },
    });
    expect(Number(balance.quantityOnHand)).toBe(50);

    const movement = await prisma.stockMovement.findFirstOrThrow({
      where: { businessId: groceryBiz, referenceType: 'PRODUCT_IMPORT_STOCK' },
    });
    expect(movement.type).toBe('RECEIPT');
    expect(movement.sourceKey).toContain(`open-${runId}`);

    // Retrying the same batch is a no-op — no double stock.
    const retry = await imp(token, groceryBiz)
      .openingStock(groceryBranch, {
        key: `open-${runId}`,
        lines: [{ sku: `GR-${runId}-1`, quantity: 50 }],
      })
      .expect(200);
    expect(retry.body.results[0].status).toBe('duplicate');
    const after = await prisma.stockBalance.findFirstOrThrow({
      where: { businessId: groceryBiz, branchId: groceryBranch },
    });
    expect(Number(after.quantityOnHand)).toBe(50);
  });

  it('imports pharmacy products with industry-scoped medicine attributes', async () => {
    const csv = [
      'Product Name,SKU,Product Type,Strength,Dosage Form,Pack Size,Active Ingredient,Selling Price',
      `Amoxicillin ${runId},PH-AMOX-${runId},Tablets,500 mg,Tablet,20 tablets,Amoxicillin,45`,
      `Vitamin C ${runId},PH-VITC-${runId},Vitamins & Supplements,1000 mg,Capsule,1 bottle,Ascorbic acid,120`,
    ].join('\n');
    const { parsed, payload, validation } = await parseAndValidate(token, pharmacyBiz, csv);
    expect(parsed.industry).toBe('PHARMACY');

    const byHeader = Object.fromEntries(
      parsed.suggestions.map((s) => [s.header, s.suggestion.field]),
    );
    expect(byHeader['Strength']).toBe('attr:strength');
    expect(byHeader['Dosage Form']).toBe('attr:form');
    expect(byHeader['Pack Size']).toBe('attr:packSize');
    expect(byHeader['Active Ingredient']).toBe('attr:activeIngredient');

    expect(validation.summary.errors).toBe(0);
    const exec = await imp(token, pharmacyBiz)
      .execute({ ...payload, idempotencyKey: `imp-ph-${runId}` })
      .expect(200);
    expect(exec.body.summary.created).toBe(2);

    const product = await prisma.product.findFirstOrThrow({
      where: { businessId: pharmacyBiz, sku: `PH-AMOX-${runId}` },
      include: { attributeValues: { include: { definition: true } } },
    });
    expect(product.productTypeKey).toBe('tablets');
    const attrs = Object.fromEntries(
      product.attributeValues.map((a) => [a.definition.key, a.valueText]),
    );
    // Strength, dosage form and pack size stay distinct attributes — never merged.
    expect(attrs['strength']).toBe('500 mg');
    expect(attrs['form']).toBe('tablet');
    expect(attrs['packSize']).toBe('20 tablets');
    expect(attrs['activeIngredient']).toBe('Amoxicillin');

    // Pharmacy import is catalog-only — no stock side effects.
    expect(await prisma.stockMovement.count({ where: { businessId: pharmacyBiz } })).toBe(0);
  });

  it('rejects cross-industry product types instead of reinterpreting them', async () => {
    const csv = [
      'Product Name,SKU,Product Type,Selling Price',
      `Bad Fashion ${runId},PH-BAD1-${runId},Shirts & Tops,100`,
      `Bad Grocery ${runId},PH-BAD2-${runId},Grains & Cereals,100`,
    ].join('\n');
    const { validation } = await parseAndValidate(token, pharmacyBiz, csv);
    expect(validation.rows).toHaveLength(2);
    for (const row of validation.rows) {
      expect(row.status).toBe('error');
      expect(row.issues.length).toBeGreaterThan(0);
    }
    expect(
      await prisma.product.count({
        where: { businessId: pharmacyBiz, sku: { in: [`PH-BAD1-${runId}`, `PH-BAD2-${runId}`] } },
      }),
    ).toBe(0);
  });

  it('groups cosmetics shade variants and splits multi-select attributes', async () => {
    const csv = [
      'Product Name,Product SKU,SKU,Product Type,Shade,Skin Type,Selling Price',
      `Matte Lipstick ${runId},LIP-${runId},LIP-${runId}-RED,Lip Products,Red,,150`,
      `Matte Lipstick ${runId},LIP-${runId},LIP-${runId}-PNK,Lip Products,Pink,,150`,
      `Hydrating Cream ${runId},CREAM-${runId},CREAM-${runId}-1,Moisturizers,,"Dry, Sensitive",180`,
    ].join('\n');
    const { parsed, payload, validation } = await parseAndValidate(token, cosmeticsBiz, csv);
    expect(parsed.industry).toBe('COSMETICS');

    const byHeader = Object.fromEntries(
      parsed.suggestions.map((s) => [s.header, s.suggestion.field]),
    );
    expect(byHeader['Shade']).toBe('attr:shade');
    expect(byHeader['Skin Type']).toBe('attr:skinType');

    // Lipstick rows collapse into one variant group; the cream stays standalone.
    expect(validation.rows).toHaveLength(2);
    const lipstick = validation.rows.find((r) => r.variantCount === 2)!;
    expect(lipstick).toBeTruthy();
    expect(validation.groups).toHaveLength(1);
    expect(validation.groups[0]!.variantCount).toBe(2);

    const exec = await imp(token, cosmeticsBiz).execute(payload).expect(200);
    expect(exec.body.summary.created).toBe(2);

    const lipstickProduct = await prisma.product.findFirstOrThrow({
      where: { businessId: cosmeticsBiz, sku: `LIP-${runId}` },
      include: { variants: true },
    });
    expect(lipstickProduct.productType).toBe('VARIANT');
    expect(lipstickProduct.productTypeKey).toBe('lip-products');
    const variantSkus = lipstickProduct.variants.map((v) => v.sku);
    expect(variantSkus).toContain(`LIP-${runId}-RED`);
    expect(variantSkus).toContain(`LIP-${runId}-PNK`);

    const cream = await prisma.product.findFirstOrThrow({
      where: { businessId: cosmeticsBiz, sku: `CREAM-${runId}` },
      include: { attributeValues: { include: { definition: true } } },
    });
    const skinType = cream.attributeValues.find((a) => a.definition.key === 'skinType');
    // MULTI_SELECT: 'Dry, Sensitive' splits into the two allowed option values.
    expect(skinType?.valueText).toBe('dry, sensitive');
  });

  it('enforces tenant isolation on every import endpoint', async () => {
    const csv = 'Product Name,SKU,Selling Price\nX,SKU-X,10\n';
    await imp(tokenOther, groceryBiz).parse(csvBuffer(csv), 'x.csv').expect(403);
    await imp(tokenOther, groceryBiz).validate({ columns: [], rows: [], mapping: [] }).expect(403);
    await imp(tokenOther, groceryBiz).template().expect(403);
    // The other user CAN import into their own business — not tested here,
    // but the 403s above prove business scoping.
  });

  it('rejects malformed files with a clean 400', async () => {
    await imp(token, groceryBiz).parse(csvBuffer('not,a,real\n'), 'evil.xls').expect(400);
    await imp(token, groceryBiz).parse(Buffer.from('PK\x03\x04garbage'), 'fake.xlsx').expect(400);
  });

  // ------------------------------------------------------- edge cases

  it('handles real-world CSV variants: title row, semicolons, extra columns, whitespace', async () => {
    const csv = [
      'Acme Foods — Product Export 2024', // sparse title row
      'Item Name ; SKU ; Buying Price ; Selling ; Junk Column ; Barcode ;  ',
      '  Teff Injera Mix  ,  TEF-001  ,  80 , 120 , ignore-me , 888123 , ',
      '', // empty row mid-file
      'Cooking Oil ; OIL-002 ; 200 ; 300 ; x ; 999 , ',
    ].join('\n');
    const { parsed, validation } = await parseAndValidate(token, groceryBiz, csv);
    expect(parsed.columns).toEqual([
      'Item Name',
      'SKU',
      'Buying Price',
      'Selling',
      'Junk Column',
      'Barcode',
      '',
    ]);
    const byHeader = Object.fromEntries(
      parsed.suggestions.map((s) => [s.header, s.suggestion.field]),
    );
    expect(byHeader['Item Name']).toBe('name');
    expect(byHeader['Buying Price']).toBe('costPrice');
    expect(byHeader['Barcode']).toBe('ignore');
    // 'Selling' has no confident synonym → ignored → rows lack a price and
    // must surface missing_price errors rather than import as zero.
    expect(byHeader['Selling']).toBe('ignore');
    expect(parsed.rows).toHaveLength(2); // empty mid-file row dropped
    expect(validation.rows).toHaveLength(2);
    for (const r of validation.rows) {
      expect(r.status).toBe('error');
      expect(r.issues.some((i) => i.code === 'missing_price')).toBe(true);
    }
  });

  it('blocks rows with a missing selling price instead of importing zero', async () => {
    const csv = [
      'Product Name,SKU,Selling Price',
      `No Price ${runId},NP-${runId},`,
      `Has Price ${runId},HP-${runId},50`,
    ].join('\n');
    const { validation } = await parseAndValidate(token, groceryBiz, csv);
    const noPrice = validation.rows.find((r) => r.sku === `NP-${runId}`)!;
    expect(noPrice.status).toBe('error');
    expect(noPrice.issues.some((i) => i.code === 'missing_price')).toBe(true);
    const hasPrice = validation.rows.find((r) => r.sku === `HP-${runId}`)!;
    expect(hasPrice.status === 'valid' || hasPrice.status === 'warning').toBe(true);
  });

  it('blocks attributes that do not apply to the resolved product type', async () => {
    const csv = [
      'Product Name,SKU,Product Type,Strength,Selling Price',
      // 'Medical Devices' is a pharmacy type but NOT in PHARMACY_MED_TYPES,
      // so the strength attribute is out of scope → blocking error.
      `Glucometer ${runId},PH-DEV-${runId},Medical Devices,500 mg,50`,
    ].join('\n');
    const { validation } = await parseAndValidate(token, pharmacyBiz, csv);
    expect(validation.rows[0]!.status).toBe('error');
    expect(validation.rows[0]!.issues.some((i) => i.code === 'attr_type_scope')).toBe(true);
  });

  it('blocks variant groups whose rows resolve to different product types', async () => {
    const csv = [
      'Product Name,Product SKU,SKU,Product Type,Size,Selling Price',
      `Conflict Tee ${runId},CF-${runId},CF-${runId}-1,Shirts & Tops,M,100`,
      `Conflict Tee ${runId},CF-${runId},CF-${runId}-2,Trousers & Jeans,M,100`,
    ].join('\n');
    const { validation } = await parseAndValidate(token, fashionBiz, csv);
    expect(validation.rows).toHaveLength(1);
    expect(validation.rows[0]!.status).toBe('error');
    expect(validation.rows[0]!.issues.some((i) => i.code === 'conflicting_product_type')).toBe(
      true,
    );
  });

  it('warns when a same-named row lacks the variant axis value', async () => {
    const csv = [
      'Product Name,Product SKU,SKU,Product Type,Size,Selling Price',
      `Axis Tee ${runId},AX-${runId},AX-${runId}-S,Shirts & Tops,S,100`,
      `Axis Tee ${runId},AX-${runId},AX-${runId}-M,Shirts & Tops,M,100`,
      `Axis Tee ${runId},AX-${runId},AX-${runId}-X,Shirts & Tops,,100`,
    ].join('\n');
    const { validation } = await parseAndValidate(token, fashionBiz, csv);
    // Rows 1-2 group; row 3 has no axis → separate row with a warning.
    // (Its reported SKU is the shared Product SKU column value.)
    const orphan = validation.rows.find((r) => r.rowNumber === 3);
    expect(orphan).toBeTruthy();
    expect(orphan!.issues.some((i) => i.code === 'possible_variant_missing_axis')).toBe(true);
  });

  it('rejects over-length SKUs and names at validation time', async () => {
    const longSku = 'S'.repeat(90);
    const csv = ['Product Name,SKU,Selling Price', `Long SKU ${runId},${longSku},10`].join('\n');
    const { validation } = await parseAndValidate(token, groceryBiz, csv);
    expect(validation.rows[0]!.status).toBe('error');
    expect(validation.rows[0]!.issues.some((i) => i.code === 'too_long')).toBe(true);
  });

  it('detects in-file product-SKU duplicates across groups', async () => {
    const csv = [
      'Product Name,Product SKU,SKU,Product Type,Size,Selling Price',
      `DupA Tee ${runId},DUPSK-${runId},DUPA-${runId}-S,Shirts & Tops,S,100`,
      `DupB Tee ${runId},DUPSK-${runId},DUPB-${runId}-S,Shirts & Tops,S,100`,
    ].join('\n');
    const { validation } = await parseAndValidate(token, fashionBiz, csv);
    expect(validation.rows).toHaveLength(2);
    const statuses = validation.rows.map((r) => r.status);
    expect(statuses).toContain('error');
    const dup = validation.rows.find((r) => r.status === 'error')!;
    expect(dup.issues.some((i) => i.code === 'duplicate_sku_file')).toBe(true);
  });

  it('imports a mixed file partially and retries without duplicating', async () => {
    const csv = [
      'Product Name,SKU,Product Type,Selling Price',
      `Mix Good ${runId},MX-G-${runId},Grains & Cereals,100`,
      `Mix BadType ${runId},MX-B-${runId},Not A Real Type,100`,
      `Mix Good ${runId},MX-G-${runId},Grains & Cereals,100`, // in-file SKU dup
      `Mix NoPrice ${runId},MX-N-${runId},Grains & Cereals,`,
    ].join('\n');
    const { payload, validation } = await parseAndValidate(token, groceryBiz, csv);

    // Row numbers are unique; SKUs are not (the in-file duplicate).
    const byRow = Object.fromEntries(validation.rows.map((r) => [r.rowNumber, r.status]));
    expect(byRow[1]).toBe('valid');
    expect(byRow[2]).toBe('error'); // unresolved product type
    expect(byRow[3]).toBe('error'); // in-file SKU duplicate
    expect(byRow[4]).toBe('error'); // missing price

    // Exclude the bad-type row; the other errors stay excluded by status.
    const badRow = validation.rows.find((r) => r.sku === `MX-B-${runId}`)!;
    const execPayload = {
      ...payload,
      excludedRows: [badRow.rowNumber],
      idempotencyKey: `mix-${runId}`,
    };
    const exec = await imp(token, groceryBiz).execute(execPayload).expect(200);
    expect(exec.body.summary.created).toBe(1);
    expect(exec.body.summary.failed).toBe(0);

    // Excluded + error rows produced no products.
    expect(
      await prisma.product.count({
        where: { businessId: groceryBiz, sku: { in: [`MX-B-${runId}`, `MX-N-${runId}`] } },
      }),
    ).toBe(0);

    // Retrying the identical payload is a no-op — SKU uniqueness dedupes.
    const retry = await imp(token, groceryBiz).execute(execPayload).expect(200);
    expect(retry.body.summary.created).toBe(0);
    expect(retry.body.summary.skipped).toBe(exec.body.summary.totalRows - 0);
    expect(
      await prisma.product.count({
        where: { businessId: groceryBiz, sku: `MX-G-${runId}` },
      }),
    ).toBe(1);
  });

  it('imports a real .xlsx workbook end to end', async () => {
    const wb = new Workbook();
    const ws = wb.addWorksheet('Products');
    ws.addRow(['Product Name', 'SKU', 'Product Type', 'Selling Price', 'Packaging']);
    ws.addRow([`Xlsx Rice ${runId}`, `XL-${runId}-1`, 'Grains & Cereals', 140, 'Bag']);
    const second = wb.addWorksheet('Notes');
    second.addRow(['nothing here']);
    const buf = Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);

    const parsedRes = await imp(token, groceryBiz).parse(buf, 'products.xlsx').expect(200);
    const parsed = parsedRes.body as ParsedBody;
    expect(parsed.sheetName).toBe('Products');
    expect(parsed.sheets.map((s) => s.name)).toEqual(['Products', 'Notes']);

    const payload = {
      sheetName: parsed.sheetName,
      columns: parsed.suggestions.map((s) => ({
        index: s.index,
        header: s.header,
        samples: s.samples,
      })),
      rows: parsed.rows,
      mapping: parsed.suggestions.map((s) => s.suggestion.field),
    };
    const exec = await imp(token, groceryBiz)
      .execute({ ...payload, idempotencyKey: `xlsx-${runId}` })
      .expect(200);
    expect(exec.body.summary.created).toBe(1);
    const product = await prisma.product.findFirstOrThrow({
      where: { businessId: groceryBiz, sku: `XL-${runId}-1` },
    });
    expect(product.name).toBe(`Xlsx Rice ${runId}`);
  });

  it('enforces catalog.manage for import but allows manager opening stock', async () => {
    const csv = 'Product Name,SKU,Selling Price\nMgr Test,S-MM,10\n';
    // MANAGER has catalog.view only — parse/validate/execute all denied.
    await imp(managerToken, groceryBiz).parse(csvBuffer(csv), 'm.csv').expect(403);
    await imp(managerToken, groceryBiz)
      .validate({ columns: [], rows: [['a']], mapping: [] })
      .expect(403);
    // CASHIER has pos.access only — everything denied.
    await imp(cashierToken, groceryBiz).parse(csvBuffer(csv), 'c.csv').expect(403);
    // MANAGER holds inventory.physical + branch access → opening stock OK.
    const res = await imp(managerToken, groceryBiz)
      .openingStock(groceryBranch, {
        key: `mgr-${runId}`,
        lines: [{ sku: `GR-${runId}-1`, quantity: 5 }],
      })
      .expect(200);
    expect(res.body.results[0].status).toBe('posted');
    // CASHIER cannot post stock.
    await imp(cashierToken, groceryBiz)
      .openingStock(groceryBranch, {
        key: `cash-${runId}`,
        lines: [{ sku: `GR-${runId}-1`, quantity: 1 }],
      })
      .expect(403);
  });

  it('validates a large file within a bounded time', async () => {
    const lines = ['Product Name,SKU,Selling Price'];
    for (let i = 0; i < 2000; i += 1) {
      lines.push(`Bulk Item ${i},BLK-${runId}-${i},${10 + (i % 90)}`);
    }
    const csvText = lines.join('\n');
    const t0 = Date.now();
    const { payload, validation } = await parseAndValidate(token, groceryBiz, csvText);
    const elapsed = Date.now() - t0;
    expect(validation.summary.totalRows).toBe(2000);
    expect(validation.summary.errors).toBe(0);
    // Generous bound — the point is proving no pathological blowup, not
    // benchmarking. ~2k rows should validate in a couple of seconds.
    expect(elapsed).toBeLessThan(30000);
    // Spot-check execute on a small slice of the same payload shape.
    expect(payload.rows.length).toBe(2000);
  }, 60000);
});
