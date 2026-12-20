import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { BusinessType } from '@prisma/client';
import { PrismaService } from '../../src/database/prisma.service';
import { IndustrySeedService } from '../../src/business/services/industry-seed.service';
import { INDUSTRY_REFERENCE } from '../../src/products/reference/industry-reference.data';
import { INDUSTRY_BRAND_REFERENCES } from '../../src/products/reference/industry-brand-reference.data';

const INDUSTRIES: BusinessType[] = ['GROCERY', 'FASHION', 'PHARMACY', 'COSMETICS'];

describe('IndustrySeedService Integration', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let seed: IndustrySeedService;
  const businessIds: string[] = [];

  async function createBusiness(type: BusinessType): Promise<string> {
    const business = await prisma.business.create({
      data: {
        id: randomUUID(),
        name: `Seed Test ${type}`,
        slug: `seed-test-${type.toLowerCase()}-${randomUUID().slice(0, 8)}`,
        type,
        status: 'ACTIVE',
      },
    });
    businessIds.push(business.id);
    return business.id;
  }

  // app.init() runs IndustrySeedService.onApplicationBootstrap → backfillAll,
  // which scans every business in the (shared dev) database — well over the
  // default 20s hook timeout on a populated DB.
  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [ConfigModule.forRoot()],
      providers: [PrismaService, IndustrySeedService],
    }).compile();

    app = module.createNestApplication();
    await app.init();

    prisma = module.get<PrismaService>(PrismaService);
    seed = module.get<IndustrySeedService>(IndustrySeedService);
  }, 120000);

  afterAll(async () => {
    for (const businessId of businessIds) {
      await prisma.attributeDefinition.deleteMany({ where: { businessId } });
      await prisma.unit.deleteMany({ where: { businessId } });
      await prisma.category.deleteMany({ where: { businessId } });
      await prisma.business.delete({ where: { id: businessId } }).catch(() => {});
    }
    await app.close();
  });

  it('seeds shared product templates for all four industries', async () => {
    await seed.seedSharedTemplates();

    for (const industry of INDUSTRIES) {
      const count = await prisma.productTemplate.count({ where: { industry } });
      expect(count).toBe(INDUSTRY_REFERENCE[industry].templates.length);
      expect(count).toBeGreaterThan(0);
    }
    // Templates are shared reference data — no businessId, no price/stock.
    const sample = await prisma.productTemplate.findFirst({
      where: { industry: 'GROCERY' },
    });
    expect(sample).not.toBeNull();
    expect(sample).not.toHaveProperty('price');
  });

  it('seeds shared industry product types for all four industries', async () => {
    await seed.seedSharedProductTypes();

    for (const industry of INDUSTRIES) {
      const rows = await prisma.industryProductType.findMany({ where: { industry } });
      expect(rows).toHaveLength(INDUSTRY_REFERENCE[industry].productTypes.length);
      expect(rows.length).toBeGreaterThan(0);
      const keys = new Set(rows.map((r) => r.key));
      for (const t of INDUSTRY_REFERENCE[industry].productTypes) {
        expect(keys.has(t.key)).toBe(true);
      }
    }
  });

  it('every template typeKey references a valid type of the same industry', async () => {
    await seed.seedSharedProductTypes();
    await seed.seedSharedTemplates();

    for (const industry of INDUSTRIES) {
      const typeKeys = new Set(
        (await prisma.industryProductType.findMany({ where: { industry } })).map((t) => t.key),
      );
      const templates = await prisma.productTemplate.findMany({ where: { industry } });
      for (const tpl of templates) {
        if (tpl.typeKey !== null) {
          expect(typeKeys.has(tpl.typeKey)).toBe(true);
        }
      }
      // Spot-check: a grocery template never carries a pharmacy type key.
      if (industry === 'GROCERY') {
        const pharmacyKeys = new Set(INDUSTRY_REFERENCE.PHARMACY.productTypes.map((t) => t.key));
        for (const tpl of templates) {
          expect(pharmacyKeys.has(tpl.typeKey ?? '')).toBe(false);
        }
      }
    }
  });

  it('product type seeding is idempotent', async () => {
    await seed.seedSharedProductTypes();
    const before = await prisma.industryProductType.count();
    await seed.seedSharedProductTypes();
    await seed.seedSharedProductTypes();
    expect(await prisma.industryProductType.count()).toBe(before);
  });

  it('seeds shared brand references for all four industries', async () => {
    await seed.seedSharedBrandReferences();

    for (const industry of INDUSTRIES) {
      const rows = await prisma.industryBrandReference.findMany({ where: { industry } });
      expect(rows).toHaveLength(INDUSTRY_BRAND_REFERENCES[industry].length);
      expect(rows.length).toBeGreaterThan(0);
      for (const r of rows) {
        expect(r.normalizedName).toBe(r.name.toLowerCase().trim());
        expect(r.isActive).toBe(true);
      }
      // Popular brands are flagged for picker ordering.
      expect(rows.some((r) => r.isPopular)).toBe(true);
    }
  });

  it('brand references never leak across industries', async () => {
    await seed.seedSharedBrandReferences();

    // Pharmacy-only manufacturer names must not appear under other industries.
    const pharmacyOnly = ['addis-pharma', 'epharm', 'cipla', 'sun-pharma'];
    for (const industry of INDUSTRIES.filter((i) => i !== 'PHARMACY')) {
      const leaked = await prisma.industryBrandReference.findMany({
        where: { industry, key: { in: pharmacyOnly } },
      });
      expect(leaked).toHaveLength(0);
    }
    // Fashion-only names must not appear under pharmacy.
    const fashionOnly = await prisma.industryBrandReference.findMany({
      where: { industry: 'PHARMACY', name: { in: ['Nike', 'Zara', 'Gucci'] } },
    });
    expect(fashionOnly).toHaveLength(0);
  });

  // Three full brand-reference upsert passes can exceed the default 20s
  // test timeout on a populated shared database.
  it('brand reference seeding is idempotent', async () => {
    await seed.seedSharedBrandReferences();
    const before = await prisma.industryBrandReference.count();
    await seed.seedSharedBrandReferences();
    await seed.seedSharedBrandReferences();
    expect(await prisma.industryBrandReference.count()).toBe(before);
  }, 120000);

  it.each(INDUSTRIES)(
    'seeds the correct starter catalog for %s businesses only',
    async (industry) => {
      const businessId = await createBusiness(industry);
      const otherIndustry = INDUSTRIES.find((i) => i !== industry)!;
      const otherKeys = new Set(INDUSTRY_REFERENCE[otherIndustry].categories.map((c) => c.key));

      await seed.seedBusinessCatalog(businessId, industry);

      const ref = INDUSTRY_REFERENCE[industry];
      const categories = await prisma.category.findMany({ where: { businessId } });
      const units = await prisma.unit.findMany({ where: { businessId } });
      const attrDefs = await prisma.attributeDefinition.findMany({
        where: { businessId },
      });

      expect(categories).toHaveLength(ref.categories.length);
      expect(units).toHaveLength(ref.units.length);
      expect(attrDefs).toHaveLength(ref.attributeDefinitions.length);

      // Subcategory parent links resolved.
      const child = categories.find((c) =>
        ref.categories.some((rc) => rc.key === c.slug && rc.parentKey),
      );
      expect(child?.parentId).not.toBeNull();

      // No cross-industry leakage: none of this industry's category slugs
      // collide with another industry's, and every seeded slug belongs to
      // this industry's reference set.
      const ownKeys = new Set(ref.categories.map((c) => c.key));
      for (const c of categories) {
        expect(ownKeys.has(c.slug)).toBe(true);
      }
      // Sanity: other industry's distinctive keys are absent.
      const leaked = categories.filter((c) =>
        [...otherKeys].some((k) => k === c.slug && !ownKeys.has(k)),
      );
      expect(leaked).toHaveLength(0);

      // Attribute definitions carry SELECT vocabularies where defined.
      const withOptions = attrDefs.filter((d) => d.options !== null);
      expect(withOptions.length).toBeGreaterThan(0);
    },
  );

  it('is idempotent — repeated runs create no duplicates', async () => {
    const businessId = await createBusiness('GROCERY');
    await seed.seedBusinessCatalog(businessId, 'GROCERY');
    const before = {
      categories: await prisma.category.count({ where: { businessId } }),
      units: await prisma.unit.count({ where: { businessId } }),
      attrDefs: await prisma.attributeDefinition.count({ where: { businessId } }),
    };

    await seed.seedBusinessCatalog(businessId, 'GROCERY');
    await seed.seedBusinessCatalog(businessId, 'GROCERY');

    expect(await prisma.category.count({ where: { businessId } })).toBe(before.categories);
    expect(await prisma.unit.count({ where: { businessId } })).toBe(before.units);
    expect(await prisma.attributeDefinition.count({ where: { businessId } })).toBe(before.attrDefs);
  });

  it('preserves user-created and user-edited records on re-seed', async () => {
    const businessId = await createBusiness('PHARMACY');
    await seed.seedBusinessCatalog(businessId, 'PHARMACY');

    // User creates a custom category and renames a seeded one.
    await prisma.category.create({
      data: {
        businessId,
        slug: 'my-custom-category',
        name: 'My Custom Category',
        path: 'my-custom-category',
        sortOrder: 99,
      },
    });
    const seeded = await prisma.category.findFirstOrThrow({
      where: { businessId, slug: 'analgesics' },
    });
    await prisma.category.update({
      where: { id: seeded.id },
      data: { name: 'User Renamed Category' },
    });

    await seed.seedBusinessCatalog(businessId, 'PHARMACY');

    const customs = await prisma.category.findMany({
      where: { businessId, slug: 'my-custom-category' },
    });
    expect(customs).toHaveLength(1);
    const renamed = await prisma.category.findUniqueOrThrow({
      where: { id: seeded.id },
    });
    expect(renamed.name).toBe('User Renamed Category');
  });

  // backfillAll upserts the full starter set for every business in the
  // shared test database — allow well beyond the default 20s timeout.
  it('backfillAll seeds pre-existing businesses without duplicates', async () => {
    const businessId = await createBusiness('COSMETICS');
    // Simulate a business created before seeding existed.
    await prisma.category.deleteMany({ where: { businessId } });
    await prisma.unit.deleteMany({ where: { businessId } });
    await prisma.attributeDefinition.deleteMany({ where: { businessId } });

    const result = await seed.backfillAll();
    expect(result.businesses).toBeGreaterThanOrEqual(1);

    const categories = await prisma.category.count({ where: { businessId } });
    expect(categories).toBe(INDUSTRY_REFERENCE.COSMETICS.categories.length);

    // Second backfill stays stable.
    await seed.backfillAll();
    expect(await prisma.category.count({ where: { businessId } })).toBe(categories);
  }, 300_000);

  it('never creates products, brands, or stock', async () => {
    const businessId = await createBusiness('FASHION');
    await seed.seedSharedTemplates();
    await seed.seedBusinessCatalog(businessId, 'FASHION');

    expect(await prisma.product.count({ where: { businessId } })).toBe(0);
    expect(await prisma.brand.count({ where: { businessId } })).toBe(0);
    expect(await prisma.stockBalance.count({ where: { businessId } })).toBe(0);
  });
});
