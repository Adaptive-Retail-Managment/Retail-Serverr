import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { AttributeEntityType, BusinessType, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { INDUSTRY_REFERENCE } from '../../products/reference/industry-reference.data';
import { INDUSTRY_BRAND_REFERENCES } from '../../products/reference/industry-brand-reference.data';

type Db = Prisma.TransactionClient | PrismaService;

/**
 * Idempotent industry catalog seed.
 *
 * - ProductTemplate rows are SHARED reference data (industry + key), seeded
 *   once for every BusinessType.
 * - Categories, Units and AttributeDefinitions are business-owned in the
 *   schema, so each business gets its industry's starter set.
 *
 * Every write is an upsert keyed on the natural unique constraint with an
 * empty `update` — re-running never overwrites user edits and never creates
 * duplicates. Nothing here creates Products, Brands, or stock.
 */
@Injectable()
export class IndustrySeedService implements OnApplicationBootstrap {
  private readonly logger = new Logger(IndustrySeedService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Seed shared product types for every industry (safe to repeat). */
  async seedSharedProductTypes(db: Db = this.prisma): Promise<void> {
    for (const [industry, ref] of Object.entries(INDUSTRY_REFERENCE) as [
      BusinessType,
      (typeof INDUSTRY_REFERENCE)[BusinessType],
    ][]) {
      for (const type of ref.productTypes) {
        await db.industryProductType.upsert({
          where: { industry_key: { industry, key: type.key } },
          update: {},
          create: {
            industry,
            key: type.key,
            name: type.name,
            sortOrder: type.sortOrder,
          },
        });
      }
    }
  }

  /**
   * Seed shared, verified brand references for every industry (safe to
   * repeat). These are suggestions only — picking one materializes a
   * business-owned Brand row; nothing here touches business brands.
   */
  async seedSharedBrandReferences(db: Db = this.prisma): Promise<void> {
    for (const [industry, brands] of Object.entries(INDUSTRY_BRAND_REFERENCES) as [
      BusinessType,
      (typeof INDUSTRY_BRAND_REFERENCES)[BusinessType],
    ][]) {
      for (const brand of brands) {
        const normalizedName = brand.name.toLowerCase().trim();
        await db.industryBrandReference.upsert({
          where: { industry_normalizedName: { industry, normalizedName } },
          // name/key/origin are seed-owned reference data — safe to refresh.
          update: {
            key: brand.key,
            name: brand.name,
            countryOfOrigin: brand.countryOfOrigin ?? null,
            categoryKey: brand.categoryKey ?? null,
            isPopular: brand.isPopular ?? false,
            isActive: true,
          },
          create: {
            industry,
            key: brand.key,
            name: brand.name,
            normalizedName,
            countryOfOrigin: brand.countryOfOrigin,
            categoryKey: brand.categoryKey,
            isPopular: brand.isPopular ?? false,
          },
        });
      }
    }
  }

  /** Seed shared industry categories for every industry (safe to repeat). */
  async seedSharedCategories(db: Db = this.prisma): Promise<void> {
    for (const [industry, ref] of Object.entries(INDUSTRY_REFERENCE) as [
      BusinessType,
      (typeof INDUSTRY_REFERENCE)[BusinessType],
    ][]) {
      for (const cat of ref.categories) {
        await db.industryCategory.upsert({
          where: { industry_key: { industry, key: cat.key } },
          update: {},
          create: {
            industry,
            key: cat.key,
            name: cat.name,
            parentKey: cat.parentKey ?? null,
            sortOrder: cat.sortOrder,
          },
        });
      }
    }
  }

  /** Seed shared templates for every industry (safe to repeat). */
  async seedSharedTemplates(db: Db = this.prisma): Promise<void> {
    for (const [industry, ref] of Object.entries(INDUSTRY_REFERENCE) as [
      BusinessType,
      (typeof INDUSTRY_REFERENCE)[BusinessType],
    ][]) {
      for (const tpl of ref.templates) {
        await db.productTemplate.upsert({
          where: { industry_key: { industry, key: tpl.key } },
          // typeKey is seed-owned reference data (users cannot edit
          // templates) — updating it backfills the column on existing rows.
          update: { typeKey: tpl.typeKey ?? null },
          create: {
            industry,
            key: tpl.key,
            name: tpl.name,
            description: tpl.description,
            productType: tpl.productType ?? 'STANDARD',
            unitCode: tpl.unitCode,
            categoryKey: tpl.categoryKey,
            typeKey: tpl.typeKey,
            attributes: tpl.attributes ? (tpl.attributes as Prisma.InputJsonValue) : undefined,
            sortOrder: tpl.sortOrder,
          },
        });
      }
    }
  }

  /**
   * Seed one business's industry catalog: starter categories (two passes so
   * children resolve parentId), units and PRODUCT attribute definitions.
   * Brands are deliberately not seeded — businesses add their own.
   */
  async seedBusinessCatalog(
    businessId: string,
    type: BusinessType,
    db: Db = this.prisma,
  ): Promise<void> {
    const ref = INDUSTRY_REFERENCE[type];
    if (!ref) return;

    // Pass 1: top-level categories.
    const parentIdByKey = new Map<string, string>();
    for (const cat of ref.categories.filter((c) => !c.parentKey)) {
      const row = await db.category.upsert({
        where: { businessId_slug: { businessId, slug: cat.key } },
        update: { categoryKey: cat.key },
        create: {
          businessId,
          slug: cat.key,
          name: cat.name,
          categoryKey: cat.key,
          path: cat.key,
          sortOrder: cat.sortOrder,
        },
      });
      parentIdByKey.set(cat.key, row.id);
    }

    // Pass 2: subcategories.
    for (const cat of ref.categories.filter((c) => c.parentKey)) {
      const parentId = parentIdByKey.get(cat.parentKey!);
      await db.category.upsert({
        where: { businessId_slug: { businessId, slug: cat.key } },
        update: { categoryKey: cat.key },
        create: {
          businessId,
          slug: cat.key,
          name: cat.name,
          categoryKey: cat.key,
          parentId: parentId ?? null,
          path: parentId ? `${cat.parentKey}/${cat.key}` : cat.key,
          sortOrder: cat.sortOrder,
        },
      });
    }

    // Units (business-scoped, matching ProductService.ensureUnit's model).
    for (const unit of ref.units) {
      await db.unit.upsert({
        where: { businessId_code: { businessId, code: unit.code } },
        update: {},
        create: { businessId, code: unit.code, name: unit.name, kind: unit.kind },
      });
    }

    // PRODUCT attribute definitions with SELECT vocabularies. Attribute
    // definitions are seed-owned reference data (there is no edit surface),
    // so re-seeding refreshes vocabulary/dataType/type-scoping fields —
    // mirroring how template typeKey is refreshed above.
    for (const def of ref.attributeDefinitions) {
      await db.attributeDefinition.upsert({
        where: {
          businessId_entityType_key: {
            businessId,
            entityType: AttributeEntityType.PRODUCT,
            key: def.key,
          },
        },
        update: {
          label: def.label,
          dataType: def.dataType,
          isVariantAxis: def.isVariantAxis ?? false,
          options: def.options ? (def.options as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
          productTypeKeys: def.productTypeKeys
            ? (def.productTypeKeys as unknown as Prisma.InputJsonValue)
            : Prisma.DbNull,
          sortOrder: def.sortOrder,
        },
        create: {
          businessId,
          entityType: AttributeEntityType.PRODUCT,
          key: def.key,
          label: def.label,
          dataType: def.dataType,
          isVariantAxis: def.isVariantAxis ?? false,
          options: def.options ? (def.options as unknown as Prisma.InputJsonValue) : undefined,
          productTypeKeys: def.productTypeKeys
            ? (def.productTypeKeys as unknown as Prisma.InputJsonValue)
            : undefined,
          sortOrder: def.sortOrder,
        },
      });
    }
  }

  /** Backfill every existing business with its industry's starter catalog. */
  async backfillAll(db: Db = this.prisma): Promise<{ businesses: number }> {
    await this.seedSharedProductTypes(db);
    await this.seedSharedCategories(db);
    await this.seedSharedTemplates(db);
    await this.seedSharedBrandReferences(db);
    const businesses = await db.business.findMany({ select: { id: true, type: true } });
    for (const b of businesses) {
      try {
        await this.seedBusinessCatalog(b.id, b.type, db);
        await this.backfillCategoryKeys(b.id, b.type, db);
        await this.backfillBrandKeys(b.id, b.type, db);
      } catch (error) {
        // A business deleted mid-backfill (or any per-business failure) must
        // not abort seeding for the rest.
        this.logger.warn(
          `Industry catalog seed skipped for business ${b.id}: ${(error as Error).message}`,
        );
      }
    }
    return { businesses: businesses.length };
  }

  /**
   * Backfill brandKey for existing brands that match industry references.
   * This is safe to run multiple times — it only sets brandKey when a match
   * is found and the field is currently null.
   */
  private async backfillBrandKeys(
    businessId: string,
    type: BusinessType,
    db: Db = this.prisma,
  ): Promise<void> {
    const brands = await db.brand.findMany({
      where: { businessId, brandKey: null },
      select: { id: true, name: true },
    });
    for (const brand of brands) {
      const normalizedName = brand.name.toLowerCase().trim();
      const ref = await db.industryBrandReference.findFirst({
        where: { industry: type, normalizedName, isActive: true },
        select: { key: true },
      });
      if (ref) {
        await db.brand.update({
          where: { id: brand.id },
          data: { brandKey: ref.key },
        });
      }
    }
  }

  /**
   * Backfill categoryKey for existing categories that match industry references.
   * This is safe to run multiple times — it only sets categoryKey when a match
   * is found and the field is currently null.
   */
  private async backfillCategoryKeys(
    businessId: string,
    type: BusinessType,
    db: Db = this.prisma,
  ): Promise<void> {
    const categories = await db.category.findMany({
      where: { businessId, categoryKey: null },
      select: { id: true, slug: true },
    });
    for (const category of categories) {
      const ref = await db.industryCategory.findFirst({
        where: { industry: type, key: category.slug, isActive: true },
        select: { key: true },
      });
      if (ref) {
        await db.category.update({
          where: { id: category.id },
          data: { categoryKey: ref.key },
        });
      }
    }
  }

  /**
   * On API start, ensure shared templates exist and backfill any business
   * created before seeding was introduced. Idempotent — safe on every boot.
   */
  async onApplicationBootstrap(): Promise<void> {
    try {
      const result = await this.backfillAll();
      this.logger.log(
        `Industry catalog seed complete: ${result.businesses} business(es) backfilled`,
      );
    } catch (error) {
      // Seeding must never block API startup.
      this.logger.error('Industry catalog seed failed', error as Error);
    }
  }
}
