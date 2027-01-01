import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  ProductStatus,
  ProductType,
  AttributeDataType,
  AttributeEntityType,
  UnitKind,
  PriceListStatus,
} from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import {
  CreateProductDto,
  ListProductsQueryDto,
  ProductDto,
  ProductListDto,
  ProductVariantDto,
  UpdateProductDto,
} from '../dto/product.dto';

type AttrMap = Record<string, string | number | boolean>;

/** Live stock position for one variant at one branch (from StockBalance). */
export interface VariantBranchStock {
  branchId: string;
  onHand: number;
  reserved: number;
}

type StockByVariant = Map<string, VariantBranchStock[]>;

const PRODUCT_INCLUDE = {
  category: { select: { id: true } },
  brand: { select: { id: true, name: true } },
  unit: { select: { id: true, code: true, name: true } },
  attributeValues: { include: { definition: { select: { key: true, dataType: true } } } },
  variants: {
    orderBy: { createdAt: 'asc' as const },
    include: {
      unit: { select: { id: true, code: true, name: true } },
      attributeValues: { include: { definition: { select: { key: true, dataType: true } } } },
      productPrices: {
        where: { effectiveTo: null },
        orderBy: { effectiveFrom: 'desc' as const },
        take: 1,
      },
    },
  },
} satisfies Prisma.ProductInclude;

type ProductWithRelations = Prisma.ProductGetPayload<{ include: typeof PRODUCT_INCLUDE }>;

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'item'
  );
}

/**
 * Business-scoped product CRUD. The schema is fully normalized — prices live
 * on ProductPrice (default PriceList + variant), attributes on
 * ProductAttributeValue (requires an AttributeDefinition per key), and units
 * are Unit rows — so this service lazily ensures those supporting rows.
 * Product creation never creates stock.
 */
@Injectable()
export class ProductService {
  constructor(private readonly prisma: PrismaService) {}

  // ---------- lookups / ensure helpers ----------

  private async ensureUnit(businessId: string, code: string) {
    const normalized = code.trim().toUpperCase().slice(0, 32) || 'PIECE';
    return this.prisma.unit.upsert({
      where: { businessId_code: { businessId, code: normalized } },
      update: {},
      create: {
        businessId,
        code: normalized,
        name: code.trim() || normalized,
        kind: UnitKind.COUNT,
      },
    });
  }

  private async ensureBrand(businessId: string, name: string) {
    const trimmed = name.trim();
    const code = slugify(trimmed).toUpperCase().slice(0, 40);
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { type: true },
    });
    const normalizedName = trimmed.toLowerCase();
    const brandRef = business
      ? await this.prisma.industryBrandReference.findFirst({
          where: { industry: business.type, normalizedName, isActive: true },
          select: { key: true },
        })
      : null;

    // Resolve an existing business brand by name before falling back to the
    // derived code. This ensures a manually-created or legacy brand is
    // validated instead of silently creating a separate custom brand.
    const existing = await this.prisma.brand.findFirst({
      where: {
        businessId,
        name: { equals: trimmed, mode: 'insensitive' },
      },
      select: { id: true, brandKey: true, archivedAt: true },
    });
    if (existing) {
      if (brandRef?.key && existing.brandKey !== brandRef.key) {
        return this.prisma.brand.update({
          where: { businessId_id: { businessId, id: existing.id } },
          data: { name: trimmed, brandKey: brandRef.key },
          select: { id: true, brandKey: true, archivedAt: true },
        });
      }
      if (existing.archivedAt) {
        return existing;
      }
      return existing;
    }

    return this.prisma.brand.upsert({
      where: { businessId_code: { businessId, code } },
      update: { name: trimmed, brandKey: brandRef?.key ?? undefined },
      create: { businessId, code, name: trimmed, brandKey: brandRef?.key ?? null },
    });
  }

  /**
   * Resolve an industry product-type key against the business's own
   * industry. Returns null when unset; rejects keys that do not belong to
   * the business's industry so cross-industry types cannot be stored.
   */
  private async resolveTypeKey(businessId: string, key?: string): Promise<string | null> {
    const trimmed = key?.trim();
    if (!trimmed) return null;
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { type: true },
    });
    if (!business) return null;
    const type = await this.prisma.industryProductType.findFirst({
      where: { industry: business?.type, key: trimmed, isActive: true },
      select: { key: true },
    });
    if (!type) {
      throw new BadRequestException(`Unknown product type '${trimmed}' for this business`);
    }
    return type.key;
  }

  /**
   * Validate that a category belongs to the business's industry by checking
   * its categoryKey against IndustryCategory. Returns null when categoryId is
   * unset; rejects categories that don't have a valid industry-specific key.
   */
  private async validateCategoryIndustry(businessId: string, categoryId?: string): Promise<void> {
    if (!categoryId) return;
    const category = await this.prisma.category.findUnique({
      where: { businessId_id: { businessId, id: categoryId } },
      select: { categoryKey: true, archivedAt: true },
    });
    if (!category) {
      throw new BadRequestException('Category does not belong to this business');
    }
    if (category.archivedAt) {
      throw new BadRequestException('Cannot assign an archived category');
    }
    if (!category.categoryKey) {
      throw new BadRequestException('Category must have an industry-specific key');
    }
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { type: true },
    });
    if (!business) return;
    const industryCategory = await this.prisma.industryCategory.findFirst({
      where: { industry: business.type, key: category.categoryKey, isActive: true },
      select: { key: true },
    });
    if (!industryCategory) {
      throw new BadRequestException(
        `Category key '${category.categoryKey}' is not valid for this business's industry`,
      );
    }
  }

  /**
   * Validate that a brand belongs to the business's industry by checking
   * its brandKey against IndustryBrandReference. Returns null when brand is
   * unset; allows custom brands (no brandKey) but validates brandKey when present.
   */
  private async validateBrandIndustry(businessId: string, brandId?: string): Promise<void> {
    if (!brandId) return;
    const brand = await this.prisma.brand.findUnique({
      where: { businessId_id: { businessId, id: brandId } },
      select: { brandKey: true, archivedAt: true },
    });
    if (!brand) {
      throw new BadRequestException('Brand does not belong to this business');
    }
    if (brand.archivedAt) {
      throw new BadRequestException('Cannot assign an archived brand');
    }
    // Custom brands without a brandKey are allowed
    if (!brand.brandKey) return;
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { type: true },
    });
    if (!business) return;
    const industryBrand = await this.prisma.industryBrandReference.findFirst({
      where: { industry: business.type, key: brand.brandKey, isActive: true },
      select: { key: true },
    });
    if (!industryBrand) {
      throw new BadRequestException(
        `Brand key '${brand.brandKey}' is not valid for this business's industry`,
      );
    }
  }

  /**
   * SKU uniqueness spans BOTH the Product and ProductVariant tables — the
   * default variant reuses the product SKU, so a product SKU colliding with
   * any variant SKU would fail at the variant insert anyway. Validates the
   * full post-save SKU set before writing: duplicates inside the payload,
   * variant SKU == product SKU, and clashes with variants owned by other
   * products (or unclaimed SKUs on create).
   */
  private async assertSkusAvailable(
    businessId: string,
    productSku: string,
    variantInputs: { id?: string; sku?: string }[],
    defaultVariantId?: string | null,
  ) {
    const variantSkus = variantInputs.map((v) => v.sku?.trim() ?? '').filter(Boolean);
    const seen = new Set<string>();
    for (const s of variantSkus) {
      if (seen.has(s)) {
        throw new ConflictException(`Duplicate variant SKU '${s}' in this request`);
      }
      seen.add(s);
    }
    if (variantSkus.includes(productSku)) {
      throw new ConflictException(`Variant SKU '${productSku}' clashes with the product SKU`);
    }

    const candidates = [...new Set([productSku, ...variantSkus])];
    const rows = await this.prisma.productVariant.findMany({
      where: { businessId, sku: { in: candidates } },
      select: { id: true, sku: true },
    });
    if (rows.length === 0) return;

    // Intended owner of each claimed SKU after the save. Payload variants
    // with ids keep their row; the product SKU belongs to the default
    // variant (null on create — it does not exist yet, so any hit is foreign).
    const ownerBySku = new Map<string, string | null>();
    for (const v of variantInputs) {
      const s = v.sku?.trim();
      if (v.id && s) ownerBySku.set(s, v.id);
    }
    ownerBySku.set(productSku, defaultVariantId ?? null);

    for (const row of rows) {
      const owner = ownerBySku.get(row.sku);
      if (owner === undefined || owner === null || owner !== row.id) {
        throw new ConflictException(`SKU '${row.sku}' is already in use in this business`);
      }
    }
  }

  /** Maps the (businessId, sku) unique-index race to a clean 409. */
  private rethrowSkuConflict(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException('SKU already exists in this business');
    }
    throw error;
  }

  /**
   * Fills in missing variant SKUs before validation. Generated SKUs derive
   * from the product SKU plus a slug of the variant name and are checked
   * against BOTH the ProductVariant and Product tables — a variant SKU that
   * duplicated another product's SKU would make till-side SKU lookups
   * ambiguous even though the DB constraints are per-table.
   */
  private async resolveVariantSkus(
    businessId: string,
    productSku: string,
    variants: { sku?: string; name: string }[],
  ) {
    const taken = new Set<string>();
    for (const v of variants) {
      const trimmed = v.sku?.trim();
      if (trimmed) {
        v.sku = trimmed;
        taken.add(trimmed);
        continue;
      }
      const base = `${productSku}-${slugify(v.name || 'variant')}`.slice(0, 80);
      let candidate = base;
      let suffix = 2;
      while (true) {
        const clash =
          candidate === productSku ||
          taken.has(candidate) ||
          (await this.prisma.productVariant.findFirst({
            where: { businessId, sku: candidate },
            select: { id: true },
          })) !== null ||
          (await this.prisma.product.findFirst({
            where: { businessId, sku: candidate },
            select: { id: true },
          })) !== null;
        if (!clash) break;
        candidate = `${base}-${suffix}`.slice(0, 80);
        suffix += 1;
      }
      v.sku = candidate;
      taken.add(candidate);
    }
  }

  private async ensurePriceList(businessId: string) {
    return this.prisma.priceList.upsert({
      where: { businessId_name: { businessId, name: 'DEFAULT' } },
      update: { isDefault: true, status: PriceListStatus.ACTIVE },
      create: {
        businessId,
        name: 'DEFAULT',
        currency: 'ETB',
        isDefault: true,
        status: PriceListStatus.ACTIVE,
        effectiveFrom: new Date(),
      },
    });
  }

  private async ensureAttributeDefinition(
    businessId: string,
    entityType: AttributeEntityType,
    key: string,
    value: string | number | boolean,
  ) {
    const dataType =
      typeof value === 'number'
        ? AttributeDataType.NUMBER
        : typeof value === 'boolean'
          ? AttributeDataType.BOOLEAN
          : AttributeDataType.TEXT;
    return this.prisma.attributeDefinition.upsert({
      where: {
        businessId_entityType_key: { businessId, entityType, key },
      },
      update: {},
      create: {
        businessId,
        entityType,
        key,
        label: key,
        dataType,
      },
    });
  }

  /** Replace attribute values for a product or variant (delete + recreate). */
  private async syncAttributeValues(
    tx: Prisma.TransactionClient,
    businessId: string,
    entityType: AttributeEntityType,
    target: { productId?: string; variantId?: string },
    attrs: AttrMap | undefined,
  ) {
    const where =
      entityType === AttributeEntityType.PRODUCT
        ? { businessId, productId: target.productId! }
        : { businessId, variantId: target.variantId! };
    await tx.productAttributeValue.deleteMany({ where });
    if (!attrs) return;
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === '') continue;
      const def = await this.ensureAttributeDefinition(businessId, entityType, key, value);
      await tx.productAttributeValue.create({
        data: {
          businessId,
          productId: target.productId ?? null,
          variantId: target.variantId ?? null,
          attributeDefinitionId: def.id,
          valueText: typeof value === 'string' ? value : null,
          valueNumber: typeof value === 'number' ? value : null,
          valueBoolean: typeof value === 'boolean' ? value : null,
        },
      });
    }
  }

  /** Upsert the selling price for a variant on the default price list. */
  private async syncPrice(
    tx: Prisma.TransactionClient,
    businessId: string,
    variantId: string,
    amount: number | undefined,
  ) {
    if (amount === undefined) return;
    const priceList = await this.ensurePriceList(businessId);
    const existing = await tx.productPrice.findFirst({
      where: { businessId, priceListId: priceList.id, variantId, effectiveTo: null },
      orderBy: { effectiveFrom: 'desc' },
    });
    if (existing) {
      await tx.productPrice.update({
        where: { id: existing.id },
        data: { amount, effectiveTo: new Date() },
      });
    }
    await tx.productPrice.create({
      data: {
        businessId,
        priceListId: priceList.id,
        variantId,
        amount,
        currency: 'ETB',
        effectiveFrom: new Date(),
      },
    });
  }

  // ---------- mapping ----------

  /**
   * Batch-loads StockBalance rows for a set of variants. Products carry no
   * stock columns of their own — balances are the single authority, so the
   * DTO exposes live on-hand/reserved per branch for list and detail views.
   */
  private async stockByVariant(businessId: string, variantIds: string[]): Promise<StockByVariant> {
    const map: StockByVariant = new Map();
    if (variantIds.length === 0) return map;
    const rows = await this.prisma.stockBalance.findMany({
      where: { businessId, variantId: { in: variantIds } },
      select: {
        variantId: true,
        branchId: true,
        quantityOnHand: true,
        quantityReserved: true,
      },
    });
    for (const r of rows) {
      const arr = map.get(r.variantId) ?? [];
      arr.push({
        branchId: r.branchId,
        onHand: Number(r.quantityOnHand),
        reserved: Number(r.quantityReserved),
      });
      map.set(r.variantId, arr);
    }
    return map;
  }

  /** Per-branch on-hand totals across a product's variants. */
  private productLevelStock(p: ProductWithRelations, stock: StockByVariant) {
    const totals = new Map<string, { onHand: number; reserved: number }>();
    for (const v of p.variants) {
      for (const s of stock.get(v.id) ?? []) {
        const cur = totals.get(s.branchId) ?? { onHand: 0, reserved: 0 };
        cur.onHand += s.onHand;
        cur.reserved += s.reserved;
        totals.set(s.branchId, cur);
      }
    }
    return [...totals.entries()].map(([branchId, t]) => ({ branchId, ...t }));
  }

  private toVariantDto(
    v: ProductWithRelations['variants'][number],
    stock?: StockByVariant,
  ): ProductVariantDto {
    const attributes: Record<string, string> = {};
    // Variant cost price round-trips as a VARIANT attribute (same convention
    // as the product-level costPrice) — surface it as a typed field instead.
    let costPrice: number | undefined;
    for (const av of v.attributeValues) {
      const val =
        av.valueText ??
        (av.valueNumber !== null
          ? String(av.valueNumber)
          : av.valueBoolean !== null
            ? String(av.valueBoolean)
            : '');
      if (val === '') continue;
      if (av.definition.key === 'costPrice') {
        const n = Number(val);
        if (Number.isFinite(n)) costPrice = n;
        continue;
      }
      attributes[av.definition.key] = val;
    }
    return {
      id: v.id,
      sku: v.sku,
      name: v.name,
      status: v.status.toLowerCase(),
      isDefault: v.isDefault || undefined,
      archivedAt: v.archivedAt?.toISOString(),
      unit: v.unit?.code ?? undefined,
      attributes: Object.keys(attributes).length ? attributes : undefined,
      costPrice,
      sellingPrice: v.productPrices[0] ? Number(v.productPrices[0].amount) : undefined,
      stockByBranch: (stock?.get(v.id) ?? []).map((s) => ({
        branchId: s.branchId,
        onHand: s.onHand,
        reserved: s.reserved,
      })),
    };
  }

  private toDto(p: ProductWithRelations, stock?: StockByVariant): ProductDto {
    const attributes: AttrMap = {};
    for (const av of p.attributeValues) {
      const val =
        av.valueText ?? (av.valueNumber !== null ? Number(av.valueNumber) : av.valueBoolean);
      if (val !== undefined && val !== null && val !== '') attributes[av.definition.key] = val;
    }
    // The frontend contract expects costPrice/compareAtPrice/reorderLevel —
    // the schema has no dedicated columns, so they round-trip as attributes.
    const num = (k: string) => {
      const v = attributes[k];
      return typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? Number(v) : undefined;
    };
    const defaultVariant = p.variants.find((v) => v.isDefault) ?? p.variants[0];
    return {
      id: p.id,
      businessId: p.businessId,
      name: p.name,
      description: p.description ?? undefined,
      sku: p.sku,
      categoryId: p.category?.id ?? undefined,
      brand: p.brand?.name ?? undefined,
      productType: p.productType.toLowerCase(),
      productTypeKey: p.productTypeKey ?? undefined,
      status: p.status.toLowerCase(),
      costPrice: num('costPrice') ?? 0,
      sellingPrice: defaultVariant?.productPrices[0]
        ? Number(defaultVariant.productPrices[0].amount)
        : 0,
      compareAtPrice: num('compareAtPrice'),
      currency: 'ETB',
      unit: p.unit?.code ?? p.unit?.name ?? 'piece',
      isPerishable: p.isPerishable || undefined,
      shelfLifeDays: p.shelfLifeDays ?? undefined,
      reorderLevel: num('reorderLevel'),
      images: [],
      variants: p.variants.map((v) => this.toVariantDto(v, stock)),
      stockByBranch: stock ? this.productLevelStock(p, stock) : [],
      attributes: Object.keys(attributes).length ? attributes : undefined,
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
      archivedAt: p.archivedAt?.toISOString(),
    };
  }

  // ---------- CRUD ----------

  async listProducts(businessId: string, query: ListProductsQueryDto): Promise<ProductListDto> {
    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 20, 100);
    const where: Prisma.ProductWhereInput = { businessId };

    if (query.q?.trim()) {
      const q = query.q.trim();
      where.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { sku: { contains: q, mode: 'insensitive' } },
      ];
    }
    if (query.categoryId) where.categoryId = query.categoryId;
    if (query.productTypeKey) where.productTypeKey = query.productTypeKey;
    if (query.status && query.status !== 'all') {
      where.status = query.status.toUpperCase() as ProductStatus;
    } else {
      where.status = { not: ProductStatus.ARCHIVED };
    }

    const orderBy: Prisma.ProductOrderByWithRelationInput =
      query.sort === 'name'
        ? { name: 'asc' }
        : query.sort === '-name'
          ? { name: 'desc' }
          : query.sort === 'sku'
            ? { sku: 'asc' }
            : query.sort === '-sku'
              ? { sku: 'desc' }
              : query.sort === 'created' || query.sort === '-created' || !query.sort
                ? { createdAt: query.sort === 'created' ? 'asc' : 'desc' }
                : { createdAt: 'desc' };

    // Stock-status filtering is evaluated at product level (sum of available
    // units across variants) so multi-variant products report one bucket.
    let stockFilteredIds: string[] | null = null;
    if (query.stockStatus && query.stockStatus !== 'all') {
      stockFilteredIds = await this.productIdsByStockStatus(businessId, where, query);
      where.id = { in: stockFilteredIds };
    }

    const [items, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        include: PRODUCT_INCLUDE,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.product.count({ where }),
    ]);

    const variantIds = items.flatMap((p) => p.variants.map((v) => v.id));
    const stock = await this.stockByVariant(businessId, variantIds);
    return { items: items.map((p) => this.toDto(p, stock)), total, page, pageSize };
  }

  /**
   * Resolve which products match a stock-status bucket. Candidates are the
   * products satisfying the non-stock filters; available quantity is summed
   * per product across its variants at the requested branch (or every branch
   * when branchId is omitted). reorderLevel round-trips as a product attribute
   * (same convention as toDto), defaulting to 5 like the client helpers.
   */
  private async productIdsByStockStatus(
    businessId: string,
    where: Prisma.ProductWhereInput,
    query: ListProductsQueryDto,
  ): Promise<string[]> {
    const candidates = await this.prisma.product.findMany({
      where,
      select: {
        id: true,
        attributeValues: {
          where: { definition: { key: 'reorderLevel' } },
          select: { valueNumber: true, valueText: true, valueBoolean: true },
        },
        variants: { select: { id: true } },
      },
    });
    if (candidates.length === 0) return [];

    const variantToProduct = new Map<string, string>();
    const variantIds: string[] = [];
    for (const p of candidates) {
      for (const v of p.variants) {
        variantToProduct.set(v.id, p.id);
        variantIds.push(v.id);
      }
    }
    if (variantIds.length === 0) return [];

    const balances = await this.prisma.stockBalance.findMany({
      where: {
        businessId,
        variantId: { in: variantIds },
        ...(query.branchId ? { branchId: query.branchId } : {}),
      },
      select: {
        variantId: true,
        quantityOnHand: true,
        quantityReserved: true,
      },
    });

    const availableByProduct = new Map<string, number>();
    for (const b of balances) {
      const productId = variantToProduct.get(b.variantId);
      if (!productId) continue;
      const available = Number(b.quantityOnHand) - Number(b.quantityReserved);
      availableByProduct.set(productId, (availableByProduct.get(productId) ?? 0) + available);
    }

    const reorderByProduct = new Map<string, number>();
    for (const p of candidates) {
      const raw = p.attributeValues[0];
      const parsed =
        raw?.valueNumber !== null && raw?.valueNumber !== undefined
          ? Number(raw.valueNumber)
          : raw?.valueText
            ? Number(raw.valueText)
            : raw?.valueBoolean
              ? Number(raw.valueBoolean)
              : Number.NaN;
      reorderByProduct.set(p.id, Number.isFinite(parsed) ? parsed : 5);
    }

    return candidates
      .filter((p) => {
        const available = availableByProduct.get(p.id) ?? 0;
        const reorder = reorderByProduct.get(p.id) ?? 5;
        const status =
          available <= 0 ? 'out_of_stock' : available <= reorder ? 'low_stock' : 'in_stock';
        return status === query.stockStatus;
      })
      .map((p) => p.id);
  }

  async getProduct(businessId: string, productId: string): Promise<ProductDto> {
    const p = await this.prisma.product.findUnique({
      where: { businessId_id: { businessId, id: productId } },
      include: PRODUCT_INCLUDE,
    });
    if (!p) throw new NotFoundException('Product not found');
    const stock = await this.stockByVariant(
      businessId,
      p.variants.map((v) => v.id),
    );
    return this.toDto(p, stock);
  }

  async getSummary(businessId: string) {
    const [totalProducts, activeProducts, draftProducts, archivedProducts] = await Promise.all([
      this.prisma.product.count({ where: { businessId } }),
      this.prisma.product.count({ where: { businessId, status: ProductStatus.ACTIVE } }),
      this.prisma.product.count({ where: { businessId, status: ProductStatus.DRAFT } }),
      this.prisma.product.count({ where: { businessId, status: ProductStatus.ARCHIVED } }),
    ]);
    const totalCategories = await this.prisma.category.count({
      where: { businessId, archivedAt: null },
    });
    return {
      totalProducts,
      activeProducts,
      draftProducts,
      archivedProducts,
      // Stock-derived counts require the inventory module — report zero.
      lowStockProducts: 0,
      outOfStockProducts: 0,
      totalCategories,
    };
  }

  async createProduct(businessId: string, dto: CreateProductDto): Promise<ProductDto> {
    const sku = dto.sku.trim();
    const clash = await this.prisma.product.findUnique({
      where: { businessId_sku: { businessId, sku } },
      select: { id: true },
    });
    if (clash) throw new ConflictException(`SKU '${sku}' already exists in this business`);

    await this.validateCategoryIndustry(businessId, dto.categoryId);

    const unit = await this.ensureUnit(businessId, dto.unit);
    const brand = dto.brand?.trim() ? await this.ensureBrand(businessId, dto.brand) : null;
    if (brand?.id) {
      await this.validateBrandIndustry(businessId, brand.id);
    }
    const typeKey = await this.resolveTypeKey(businessId, dto.productTypeKey);
    await this.resolveVariantSkus(businessId, sku, dto.variants ?? []);
    await this.assertSkusAvailable(businessId, sku, dto.variants ?? []);

    // Persist contract fields that have no dedicated columns as attributes.
    const extraAttrs: AttrMap = {
      ...(dto.costPrice !== undefined ? { costPrice: dto.costPrice } : {}),
      ...(dto.compareAtPrice !== undefined ? { compareAtPrice: dto.compareAtPrice } : {}),
      ...(dto.reorderLevel !== undefined ? { reorderLevel: dto.reorderLevel } : {}),
    };
    const allAttrs = { ...extraAttrs, ...(dto.attributes ?? {}) };

    const product = await this.prisma
      .$transaction(async (tx) => {
        const created = await tx.product.create({
          data: {
            businessId,
            sku,
            name: dto.name.trim(),
            description: dto.description?.trim() || null,
            productType: (dto.productType ?? 'STANDARD') as ProductType,
            productTypeKey: typeKey,
            status: ProductStatus.ACTIVE,
            categoryId: dto.categoryId ?? null,
            brandId: brand?.id ?? null,
            unitId: unit.id,
            isPerishable: dto.isPerishable ?? false,
            shelfLifeDays: dto.shelfLifeDays ?? null,
          },
        });

        // Default variant carries the product-level price (ProductPrice is
        // keyed by variant, and the schema has no product-level price column).
        const defaultVariant = await tx.productVariant.create({
          data: {
            businessId,
            productId: created.id,
            sku,
            name: dto.name.trim(),
            status: ProductStatus.ACTIVE,
            unitId: unit.id,
            isDefault: true,
          },
        });
        await this.syncPrice(tx, businessId, defaultVariant.id, dto.sellingPrice);

        await this.syncAttributeValues(
          tx,
          businessId,
          AttributeEntityType.PRODUCT,
          {
            productId: created.id,
          },
          allAttrs,
        );

        for (const v of dto.variants ?? []) {
          const variant = await tx.productVariant.create({
            data: {
              businessId,
              productId: created.id,
              sku: v.sku!.trim(),
              name: v.name.trim(),
              status: ProductStatus.ACTIVE,
              unitId: v.unit ? (await this.ensureUnit(businessId, v.unit)).id : unit.id,
            },
          });
          await this.syncPrice(tx, businessId, variant.id, v.sellingPrice);

          const variantAttrs: AttrMap = {
            ...(v.attributes ?? {}),
            ...(v.costPrice !== undefined ? { costPrice: v.costPrice } : {}),
          };
          if (Object.keys(variantAttrs).length) {
            await this.syncAttributeValues(
              tx,
              businessId,
              AttributeEntityType.VARIANT,
              {
                variantId: variant.id,
              },
              variantAttrs,
            );
          }
        }

        return created;
      })
      .catch((e) => this.rethrowSkuConflict(e));

    return this.getProduct(businessId, product.id);
  }

  async updateProduct(
    businessId: string,
    productId: string,
    dto: UpdateProductDto,
  ): Promise<ProductDto> {
    const existing = await this.prisma.product.findUnique({
      where: { businessId_id: { businessId, id: productId } },
      select: {
        id: true,
        sku: true,
        status: true,
        variants: { where: { isDefault: true }, select: { id: true }, take: 1 },
      },
    });
    if (!existing) throw new NotFoundException('Product not found');
    if (existing.status === ProductStatus.ARCHIVED) {
      throw new ConflictException('Cannot update an archived product');
    }
    const defaultVariantId = existing.variants[0]?.id ?? null;

    const sku = dto.sku.trim();
    if (sku !== existing.sku) {
      const clash = await this.prisma.product.findUnique({
        where: { businessId_sku: { businessId, sku } },
        select: { id: true },
      });
      if (clash) throw new ConflictException(`SKU '${sku}' already exists in this business`);
      // The default variant's SKU is synced inside the transaction below.
    }

    await this.validateCategoryIndustry(businessId, dto.categoryId);

    const unit = await this.ensureUnit(businessId, dto.unit);
    const brand = dto.brand?.trim() ? await this.ensureBrand(businessId, dto.brand) : null;
    if (brand?.id) {
      await this.validateBrandIndustry(businessId, brand.id);
    }
    const typeKey = await this.resolveTypeKey(businessId, dto.productTypeKey);
    // The default variant mirrors the product (its SKU IS the product SKU)
    // and is managed through the product fields — exclude it from variant
    // SKU validation and upserts so edits can't diverge the two.
    const payloadVariants = (dto.variants ?? []).filter((v) => v.id !== defaultVariantId);
    await this.resolveVariantSkus(businessId, sku, payloadVariants);
    await this.assertSkusAvailable(businessId, sku, payloadVariants, defaultVariantId);

    const extraAttrs: AttrMap = {
      costPrice: dto.costPrice,
      ...(dto.compareAtPrice !== undefined ? { compareAtPrice: dto.compareAtPrice } : {}),
      ...(dto.reorderLevel !== undefined ? { reorderLevel: dto.reorderLevel } : {}),
    };
    const allAttrs = { ...extraAttrs, ...(dto.attributes ?? {}) };

    await this.prisma
      .$transaction(async (tx) => {
        await tx.product.update({
          where: { businessId_id: { businessId, id: productId } },
          data: {
            sku,
            name: dto.name.trim(),
            description: dto.description?.trim() || null,
            productType: (dto.productType ?? 'STANDARD') as ProductType,
            productTypeKey: typeKey,
            categoryId: dto.categoryId ?? null,
            brandId: brand?.id ?? null,
            unitId: unit.id,
            isPerishable: dto.isPerishable ?? false,
            shelfLifeDays: dto.shelfLifeDays ?? null,
          },
        });

        const defaultVariant = await tx.productVariant.findFirst({
          where: { businessId, productId, isDefault: true },
        });
        if (defaultVariant) {
          // The default variant mirrors the product — keep name/SKU aligned
          // and carry the product-level selling price.
          await tx.productVariant.update({
            where: { businessId_id: { businessId, id: defaultVariant.id } },
            data: { name: dto.name.trim(), sku },
          });
          await this.syncPrice(tx, businessId, defaultVariant.id, dto.sellingPrice);
        }

        await this.syncAttributeValues(
          tx,
          businessId,
          AttributeEntityType.PRODUCT,
          {
            productId,
          },
          allAttrs,
        );

        // Variants: upsert by id when provided, otherwise create. Variants
        // omitted from the payload are archived (never hard-deleted — stock
        // balances, movements and sales history keep referencing them). The
        // default variant is exempt: it is the product's sellable face and is
        // managed through the product SKU, not the variants list.
        const keptVariantIds = payloadVariants
          .map((v) => v.id)
          .filter((id): id is string => Boolean(id));
        for (const v of payloadVariants) {
          const vUnit = v.unit ? await this.ensureUnit(businessId, v.unit) : unit;
          let variantId = v.id;
          const wantsArchived = v.status === 'ARCHIVED';
          if (variantId) {
            const owned = await tx.productVariant.findUnique({
              where: { businessId_id: { businessId, id: variantId } },
              select: { id: true, productId: true, archivedAt: true },
            });
            if (!owned || owned.productId !== productId) {
              throw new BadRequestException('Variant does not belong to this product');
            }
            // Payload status drives the lifecycle: ACTIVE (or omitted)
            // reactivates an archived variant; ARCHIVED re-archives it.
            // Variants absent from the payload are archived below.
            await tx.productVariant.update({
              where: { businessId_id: { businessId, id: variantId } },
              data: {
                sku: v.sku!.trim(),
                name: v.name.trim(),
                unitId: vUnit.id,
                status: wantsArchived ? ProductStatus.ARCHIVED : ProductStatus.ACTIVE,
                archivedAt: wantsArchived ? (owned.archivedAt ?? new Date()) : null,
              },
            });
          } else {
            const created = await tx.productVariant.create({
              data: {
                businessId,
                productId,
                sku: v.sku!.trim(),
                name: v.name.trim(),
                status: ProductStatus.ACTIVE,
                unitId: vUnit.id,
              },
            });
            variantId = created.id;
          }
          await this.syncPrice(tx, businessId, variantId, v.sellingPrice);
          const variantAttrs: AttrMap = {
            ...(v.attributes ?? {}),
            ...(v.costPrice !== undefined ? { costPrice: v.costPrice } : {}),
          };
          if (Object.keys(variantAttrs).length) {
            await this.syncAttributeValues(
              tx,
              businessId,
              AttributeEntityType.VARIANT,
              {
                variantId,
              },
              variantAttrs,
            );
          }
        }

        await tx.productVariant.updateMany({
          where: {
            businessId,
            productId,
            isDefault: false,
            NOT: { status: ProductStatus.ARCHIVED },
            ...(keptVariantIds.length > 0 ? { id: { notIn: keptVariantIds } } : {}),
          },
          data: { status: ProductStatus.ARCHIVED, archivedAt: new Date() },
        });
      })
      .catch((e) => this.rethrowSkuConflict(e));

    return this.getProduct(businessId, productId);
  }

  async setProductStatus(
    businessId: string,
    productId: string,
    status: 'ACTIVE' | 'ARCHIVED',
  ): Promise<ProductDto> {
    const existing = await this.prisma.product.findUnique({
      where: { businessId_id: { businessId, id: productId } },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Product not found');

    await this.prisma.product.update({
      where: { businessId_id: { businessId, id: productId } },
      data: {
        status: status === 'ARCHIVED' ? ProductStatus.ARCHIVED : ProductStatus.ACTIVE,
        archivedAt: status === 'ARCHIVED' ? new Date() : null,
      },
    });
    // Variants follow the product's archive state.
    await this.prisma.productVariant.updateMany({
      where: { businessId, productId },
      data: {
        status: status === 'ARCHIVED' ? ProductStatus.ARCHIVED : ProductStatus.ACTIVE,
        archivedAt: status === 'ARCHIVED' ? new Date() : null,
      },
    });

    return this.getProduct(businessId, productId);
  }
}
