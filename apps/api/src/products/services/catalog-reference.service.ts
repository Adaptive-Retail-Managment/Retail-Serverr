import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';

export interface ProductTemplateDto {
  id: string;
  key: string;
  name: string;
  description?: string;
  productType: string;
  unitCode?: string;
  categoryKey?: string;
  typeKey?: string;
  attributes?: Record<string, string>;
  sortOrder: number;
}

export interface ProductTypeOptionDto {
  key: string;
  name: string;
  sortOrder: number;
}

export interface BrandReferenceDto {
  key: string;
  name: string;
  countryOfOrigin?: string;
  categoryKey?: string;
  isPopular: boolean;
}

/** Lowercase, strip accents and punctuation — "L'Oréal" → "loreal". */
function normalizeBrandQuery(value?: string): string {
  return (value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

export interface UnitOptionDto {
  id: string;
  code: string;
  name: string;
  kind: string;
}

export interface AttributeOptionDto {
  value: string;
  label: string;
}

export interface AttributeDefinitionDto {
  id: string;
  key: string;
  label: string;
  dataType: string;
  isVariantAxis: boolean;
  isRequired: boolean;
  options?: AttributeOptionDto[];
  /**
   * Industry product-type keys this attribute applies to (empty/absent =
   * all types). Lets the form scope fields by the selected product type.
   */
  productTypeKeys?: string[];
  sortOrder: number;
}

/**
 * Read-side access to the industry reference data used by the product form:
 * shared ProductTemplates (filtered by the business's own industry — never a
 * client-supplied one), business Units, and PRODUCT AttributeDefinitions.
 */
@Injectable()
export class CatalogReferenceService {
  constructor(private readonly prisma: PrismaService) {}

  private async industryOf(businessId: string) {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { type: true },
    });
    if (!business) throw new NotFoundException('Business not found');
    return business.type;
  }

  async listTemplates(businessId: string): Promise<ProductTemplateDto[]> {
    const industry = await this.industryOf(businessId);
    const rows = await this.prisma.productTemplate.findMany({
      where: { industry, isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    return rows.map((t) => ({
      id: t.id,
      key: t.key,
      name: t.name,
      description: t.description ?? undefined,
      productType: t.productType,
      unitCode: t.unitCode ?? undefined,
      categoryKey: t.categoryKey ?? undefined,
      typeKey: t.typeKey ?? undefined,
      attributes: (t.attributes as Record<string, string> | null) ?? undefined,
      sortOrder: t.sortOrder,
    }));
  }

  /** Retail product types for the business's own industry — never a
   *  client-supplied industry, so cross-industry leakage is impossible. */
  async listProductTypes(businessId: string): Promise<ProductTypeOptionDto[]> {
    const industry = await this.industryOf(businessId);
    const rows = await this.prisma.industryProductType.findMany({
      where: { industry, isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    return rows.map((t) => ({ key: t.key, name: t.name, sortOrder: t.sortOrder }));
  }

  /**
   * Shared, verified brand references for the business's own industry.
   * Popular brands first, then alphabetical; optional case-insensitive
   * name search. Inactive references are hidden but never deleted, so
   * historical product associations stay intact.
   */
  async listBrandReferences(businessId: string, query?: string): Promise<BrandReferenceDto[]> {
    const industry = await this.industryOf(businessId);
    // Industry catalogs are small (<= ~220 rows) — filter in memory so the
    // search ignores punctuation/accents ("loreal" finds "L'Oréal").
    const rows = await this.prisma.industryBrandReference.findMany({
      where: { industry, isActive: true },
      orderBy: [{ isPopular: 'desc' }, { name: 'asc' }],
    });
    const q = normalizeBrandQuery(query);
    const filtered = q ? rows.filter((r) => normalizeBrandQuery(r.name).includes(q)) : rows;
    return filtered.map((r) => ({
      key: r.key,
      name: r.name,
      countryOfOrigin: r.countryOfOrigin ?? undefined,
      categoryKey: r.categoryKey ?? undefined,
      isPopular: r.isPopular,
    }));
  }

  async listUnits(businessId: string): Promise<UnitOptionDto[]> {
    const rows = await this.prisma.unit.findMany({
      where: { businessId },
      orderBy: [{ kind: 'asc' }, { name: 'asc' }],
    });
    return rows.map((u) => ({ id: u.id, code: u.code, name: u.name, kind: u.kind }));
  }

  async listAttributeDefinitions(businessId: string): Promise<AttributeDefinitionDto[]> {
    const rows = await this.prisma.attributeDefinition.findMany({
      where: { businessId, entityType: 'PRODUCT', archivedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { key: 'asc' }],
    });
    return rows.map((d) => ({
      id: d.id,
      key: d.key,
      label: d.label,
      dataType: d.dataType,
      isVariantAxis: d.isVariantAxis,
      isRequired: d.isRequired,
      options: Array.isArray(d.options)
        ? (d.options as unknown as AttributeOptionDto[])
        : undefined,
      productTypeKeys: Array.isArray(d.productTypeKeys)
        ? (d.productTypeKeys as unknown[]).filter((k): k is string => typeof k === 'string')
        : undefined,
      sortOrder: d.sortOrder,
    }));
  }
}
