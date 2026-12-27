import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, BusinessType, AttributeEntityType } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../database/prisma.service';
import { ProductService } from '../services/product.service';
import { StockLedgerService } from '../../inventory/services/stock-ledger.service';
import { INDUSTRY_REFERENCE } from '../reference/industry-reference.data';
import { parseImportFile, ImportFileError, type ParsedTable } from './import-parser';
import {
  normalizeHeader,
  resolveMapping,
  suggestField,
  type ColumnSuggestion,
  type ImportField,
} from './import-mapping';

// ---------------------------------------------------------------- DTO-ish types

export interface ImportColumnMeta {
  index: number;
  header: string;
  samples: string[];
}

export interface ParseResult extends ParsedTable {
  industry: BusinessType;
  suggestions: ColumnSuggestion[];
  mappingOptions: { field: ImportField; label: string }[];
}

export interface ValidateRequest {
  sheetName?: string;
  columns: ImportColumnMeta[];
  rows: string[][];
  /** User-confirmed field per column index (parallel to `columns`). */
  mapping: (string | null)[];
  /** Row numbers (1-based data rows) the user excluded in preview. */
  excludedRows?: number[];
}

export type RowStatus = 'valid' | 'warning' | 'error' | 'duplicate' | 'excluded';

export interface RowIssue {
  code: string;
  field?: string;
  message: string;
}

export interface ImportRowResult {
  rowNumber: number;
  status: RowStatus;
  name?: string;
  sku?: string;
  productTypeKey?: string;
  brand?: string;
  sellingPrice?: number;
  variantCount?: number;
  groupKey?: string;
  issues: RowIssue[];
  /** Canonical payload used at execute time — never trusted from client. */
  product?: Record<string, unknown>;
}

export interface ValidateResult {
  industry: BusinessType;
  summary: {
    totalRows: number;
    valid: number;
    warnings: number;
    errors: number;
    duplicates: number;
    excluded: number;
    variantRows: number;
  };
  rows: ImportRowResult[];
  groups: { key: string; name: string; rowNumbers: number[]; variantCount: number }[];
}

export interface ExecuteResult {
  summary: {
    totalRows: number;
    created: number;
    skipped: number;
    failed: number;
  };
  results: {
    rowNumber: number;
    status: 'created' | 'skipped' | 'failed';
    productId?: string;
    sku?: string;
    message?: string;
  }[];
}

export interface OpeningStockRequest {
  /** Client idempotency key — combined with branch+sku into sourceKey. */
  key?: string;
  lines: { sku: string; quantity: number }[];
}

interface CatalogContext {
  businessId: string;
  industry: BusinessType;
  typeKeys: Map<string, { key: string; name: string }>;
  typeMatchers: { normalized: string; key: string }[];
  attrDefs: {
    id: string;
    key: string;
    label: string;
    dataType: string;
    isRequired: boolean;
    isVariantAxis: boolean;
    options?: { value: string; label: string }[];
    productTypeKeys?: string[];
    normalizedKey: string;
    normalizedLabel: string;
  }[];
  attrByKey: Map<string, CatalogContext['attrDefs'][number]>;
  categories: { id: string; name: string; slug: string; normalized: string }[];
  units: { code: string; name: string; normalized: string }[];
  brands: { name: string; normalized: string }[];
  existingSkus: Set<string>;
  existingProductNames: Map<string, string>; // normalized name → productId
}

const SAMPLE_COUNT = 3;

function samplesOf(rows: string[][], colIndex: number): string[] {
  const out: string[] = [];
  for (const r of rows) {
    const v = r[colIndex]?.trim();
    if (v && !out.includes(v)) out.push(v);
    if (out.length >= SAMPLE_COUNT) break;
  }
  return out;
}

function parseNumber(raw: string): number | null {
  const cleaned = raw.replace(/[\s,]/g, '').replace(/etb|br|birr/gi, '');
  if (!cleaned || !/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function parseBoolean(raw: string): boolean | null {
  const v = raw.trim().toLowerCase();
  if (['yes', 'y', 'true', '1', 'አዎ', 'አይ ነው'].includes(v)) return true;
  if (['no', 'n', 'false', '0', 'አይ', 'አይደለም'].includes(v)) return false;
  return null;
}

/**
 * Product import — industry-adaptive Excel/CSV onboarding.
 *
 * The business's industry is ALWAYS resolved server-side from the
 * authenticated business row; nothing the file or client claims about
 * industry is ever trusted. All validation is deterministic and
 * authoritative — the frontend mapping/preview is advisory only.
 */
@Injectable()
export class ProductImportService {
  private readonly logger = new Logger(ProductImportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly productService: ProductService,
    private readonly stockLedger: StockLedgerService,
  ) {}

  // ------------------------------------------------------------- context

  private async loadContext(businessId: string): Promise<CatalogContext> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { type: true },
    });
    if (!business) throw new NotFoundException('Business not found');
    const industry = business.type;

    const [types, attrDefs, categories, units, bizBrands, refBrands, products, variants] =
      await Promise.all([
        this.prisma.industryProductType.findMany({
          where: { industry, isActive: true },
          select: { key: true, name: true },
        }),
        this.prisma.attributeDefinition.findMany({
          where: { businessId, entityType: AttributeEntityType.PRODUCT, archivedAt: null },
          select: {
            id: true,
            key: true,
            label: true,
            dataType: true,
            isRequired: true,
            isVariantAxis: true,
            options: true,
            productTypeKeys: true,
          },
        }),
        this.prisma.category.findMany({
          where: { businessId, archivedAt: null },
          select: { id: true, name: true, slug: true },
        }),
        this.prisma.unit.findMany({
          where: { businessId },
          select: { code: true, name: true },
        }),
        this.prisma.brand.findMany({
          where: { businessId, archivedAt: null },
          select: { name: true },
        }),
        this.prisma.industryBrandReference.findMany({
          where: { industry, isActive: true },
          select: { name: true },
        }),
        this.prisma.product.findMany({
          where: { businessId, status: { not: 'ARCHIVED' } },
          select: { id: true, name: true, sku: true, productTypeKey: true },
        }),
        this.prisma.productVariant.findMany({
          where: { businessId, status: { not: 'ARCHIVED' } },
          select: { sku: true },
        }),
      ]);

    const typeKeys = new Map(types.map((t) => [t.key, t]));
    const typeMatchers = types.map((t) => ({
      normalized: normalizeHeader(t.name),
      key: t.key,
    }));

    const attrs = attrDefs.map((d) => ({
      ...d,
      options: Array.isArray(d.options)
        ? (d.options as { value: string; label: string }[])
        : undefined,
      productTypeKeys: Array.isArray(d.productTypeKeys)
        ? (d.productTypeKeys as unknown[]).filter((k): k is string => typeof k === 'string')
        : undefined,
      normalizedKey: normalizeHeader(d.key),
      normalizedLabel: normalizeHeader(d.label),
    }));

    const existingSkus = new Set<string>();
    const existingNames = new Map<string, string>();
    for (const p of products) {
      existingSkus.add(p.sku);
      existingNames.set(normalizeHeader(p.name), p.id);
    }
    for (const v of variants) existingSkus.add(v.sku);

    return {
      businessId,
      industry,
      typeKeys,
      typeMatchers,
      attrDefs: attrs,
      attrByKey: new Map(attrs.map((a) => [a.key, a])),
      categories: categories.map((c) => ({ ...c, normalized: normalizeHeader(c.name) })),
      units: units.map((u) => ({
        ...u,
        normalized: normalizeHeader(u.code) || normalizeHeader(u.name),
      })),
      brands: [...bizBrands, ...refBrands].map((b) => ({
        name: b.name,
        normalized: normalizeHeader(b.name),
      })),
      existingSkus,
      existingProductNames: existingNames,
    };
  }

  // ------------------------------------------------------------- parse

  async parse(
    businessId: string,
    file: { originalname: string; buffer: Buffer },
    sheetName?: string,
  ): Promise<ParseResult> {
    const ctx = await this.loadContext(businessId);
    let table: ParsedTable;
    try {
      table = await parseImportFile(file.originalname, file.buffer, sheetName);
    } catch (err) {
      if (err instanceof ImportFileError) throw new BadRequestException(err.message);
      throw err;
    }

    const attributeMatchers = attrMatchers(ctx);
    const columns: ImportColumnMeta[] = table.columns.map((header, index) => ({
      index,
      header,
      samples: samplesOf(table.rows, index),
    }));
    const suggestions: ColumnSuggestion[] = columns.map((col) => ({
      ...col,
      suggestion: suggestField(col.header, col.samples, attributeMatchers),
    }));

    return {
      ...table,
      industry: ctx.industry,
      suggestions,
      mappingOptions: this.mappingOptions(ctx),
    };
  }

  private mappingOptions(ctx: CatalogContext) {
    const base: ImportField[] = [
      'name',
      'description',
      'sku',
      'productSku',
      'productType',
      'brand',
      'category',
      'unit',
      'costPrice',
      'sellingPrice',
      'compareAtPrice',
      'isPerishable',
      'shelfLifeDays',
      'openingQuantity',
      'ignore',
    ] as ImportField[];
    const labels: Partial<Record<ImportField, string>> = {
      name: 'Product name',
      description: 'Description',
      sku: 'SKU (variant/row)',
      productSku: 'Product SKU (variant parent)',
      productType: 'Product type',
      brand: 'Brand',
      category: 'Category',
      unit: 'Unit',
      costPrice: 'Cost price',
      sellingPrice: 'Selling price',
      compareAtPrice: 'Compare-at price',
      isPerishable: 'Perishable',
      shelfLifeDays: 'Shelf life (days)',
      openingQuantity: 'Opening quantity (stock step)',
      ignore: 'Ignore column',
    };
    const attrs = ctx.attrDefs.map((d) => ({
      field: `attr:${d.key}` as ImportField,
      label: `Attribute: ${d.label}`,
    }));
    return [...base.map((f) => ({ field: f, label: labels[f] ?? f })), ...attrs];
  }

  // ------------------------------------------------------------- validate

  async validate(businessId: string, dto: ValidateRequest): Promise<ValidateResult> {
    const ctx = await this.loadContext(businessId);
    const { fields, notes } = resolveMapping(dto.columns, dto.mapping, attrMatchers(ctx));
    if (notes.length) this.logger.debug(`Mapping notes: ${JSON.stringify(notes)}`);

    const excluded = new Set(dto.excludedRows ?? []);
    const fieldAt = (row: string[], field: ImportField): string => {
      const idx = fields.indexOf(field);
      return idx >= 0 ? (row[idx] ?? '').trim() : '';
    };
    const attrFields = fields
      .map((f, i) => ({ f, i }))
      .filter(
        (x): x is { f: `attr:${string}`; i: number } =>
          typeof x.f === 'string' && x.f.startsWith('attr:'),
      );

    // Pass 1 — per-row extraction into an intermediate record.
    interface RowRec {
      rowNumber: number;
      name: string;
      sku: string;
      productSku: string;
      description: string;
      productTypeKey: string;
      brand: string;
      category: string;
      unit: string;
      costPrice?: number;
      sellingPrice?: number;
      compareAtPrice?: number;
      isPerishable?: boolean;
      shelfLifeDays?: number;
      openingQuantity?: number;
      productAttrs: Record<string, string | number | boolean>;
      variantAttrs: Record<string, string>;
      typeKey: string | null;
      issues: RowIssue[];
      duplicate: boolean;
    }

    const seenSkus = new Map<string, number>();
    const recs: RowRec[] = [];

    dto.rows.forEach((row, ri) => {
      const rowNumber = ri + 1;
      const rec: RowRec = {
        rowNumber,
        name: fieldAt(row, 'name'),
        sku: fieldAt(row, 'sku'),
        productSku: fieldAt(row, 'productSku'),
        description: fieldAt(row, 'description'),
        productTypeKey: fieldAt(row, 'productType'),
        brand: fieldAt(row, 'brand'),
        category: fieldAt(row, 'category'),
        unit: fieldAt(row, 'unit'),
        productAttrs: {},
        variantAttrs: {},
        typeKey: null,
        issues: [],
        duplicate: false,
      };
      const issue = (code: string, message: string, field?: string) =>
        rec.issues.push({ code, field, message });

      // --- core fields -------------------------------------------------
      if (!rec.name) issue('missing_name', 'Product name is required', 'name');
      // A row SKU is only strictly required when no Product SKU is mapped:
      // for simple products the Product SKU alone identifies the product
      // (the default variant reuses it), and for variant groups missing
      // row SKUs are generated deterministically at create time. Requiring
      // both made single-SKU-column files fail with "SKU is required" while
      // the preview still displayed the mapped Product SKU value.
      if (!rec.sku && !rec.productSku) {
        issue('missing_sku', 'SKU or Product SKU is required', 'sku');
      }

      // DTO length limits — fail at validation, not mid-import.
      if (rec.name.length > 200)
        issue('too_long', 'Product name exceeds the 200-character limit', 'name');
      if (rec.sku.length > 80) issue('too_long', `SKU exceeds the 80-character limit`, 'sku');
      if (rec.productSku.length > 80)
        issue('too_long', 'Product SKU exceeds the 80-character limit', 'sku');
      if (rec.brand.length > 160)
        issue('too_long', 'Brand exceeds the 160-character limit', 'brand');
      if (rec.unit.length > 32) issue('too_long', 'Unit exceeds the 32-character limit', 'unit');

      // SKU checks: in-file duplicates + existing business SKUs.
      if (rec.sku) {
        const prev = seenSkus.get(rec.sku);
        if (prev !== undefined) {
          issue('duplicate_sku_file', `SKU '${rec.sku}' is also used on row ${prev}`, 'sku');
        } else {
          seenSkus.set(rec.sku, rowNumber);
        }
        if (ctx.existingSkus.has(rec.sku)) {
          rec.duplicate = true;
          issue(
            'duplicate_sku_existing',
            `SKU '${rec.sku}' already exists in this business`,
            'sku',
          );
        }
      }

      // Product type resolution (industry-scoped, server-side).
      let resolvedTypeKey: string | null = null;
      if (rec.productTypeKey) {
        const norm = normalizeHeader(rec.productTypeKey);
        const match =
          ctx.typeKeys.get(rec.productTypeKey.trim()) ??
          ctx.typeKeys.get(
            [...ctx.typeKeys.keys()].find(
              (k) =>
                normalizeHeader(ctx.typeKeys.get(k)!.name) === norm || normalizeHeader(k) === norm,
            ) ?? '',
          );
        if (match) {
          resolvedTypeKey = match.key;
          rec.typeKey = match.key;
        } else {
          issue(
            'unresolved_type',
            `Product type '${rec.productTypeKey}' does not match any ${ctx.industry.toLowerCase()} product type`,
            'productType',
          );
        }
      }

      // Brand — free text becomes a business brand via ProductService;
      // warn when it matches nothing known.
      if (rec.brand && !ctx.brands.some((b) => b.normalized === normalizeHeader(rec.brand))) {
        issue(
          'unknown_brand',
          `Brand '${rec.brand}' is not in the catalog — it will be created as a business brand`,
          'brand',
        );
      }

      // Category — match by name; unknown → warning, resolved again at
      // payload build time via categoryFor().
      if (rec.category) {
        const norm = normalizeHeader(rec.category);
        const cat = ctx.categories.find(
          (c) => c.normalized === norm || normalizeHeader(c.slug) === norm,
        );
        if (!cat)
          issue(
            'unknown_category',
            `Category '${rec.category}' not found — left unassigned`,
            'category',
          );
      }

      // Unit — match by code/name; unknown passes through (service creates it) with warning.
      if (rec.unit) {
        const norm = normalizeHeader(rec.unit);
        const u = ctx.units.find((x) => x.normalized === norm);
        if (!u)
          issue(
            'unknown_unit',
            `Unit '${rec.unit}' is not a known unit — it will be created`,
            'unit',
          );
      }

      // Prices.
      const costRaw = fieldAt(row, 'costPrice');
      const sellRaw = fieldAt(row, 'sellingPrice');
      const compareRaw = fieldAt(row, 'compareAtPrice');
      if (costRaw) {
        const n = parseNumber(costRaw);
        if (n === null || n < 0)
          issue(
            'invalid_cost',
            `Cost price '${costRaw}' is not a valid non-negative number`,
            'costPrice',
          );
        else rec.costPrice = n;
      }
      if (sellRaw) {
        const n = parseNumber(sellRaw);
        if (n === null || n < 0)
          issue(
            'invalid_price',
            `Selling price '${sellRaw}' is not a valid non-negative number`,
            'sellingPrice',
          );
        else rec.sellingPrice = n;
      } else {
        issue('missing_price', 'Selling price is required', 'sellingPrice');
      }
      if (compareRaw) {
        const n = parseNumber(compareRaw);
        if (n === null || n < 0)
          issue(
            'invalid_compare',
            `Compare-at price '${compareRaw}' is not valid`,
            'compareAtPrice',
          );
        else rec.compareAtPrice = n;
      }

      const perRaw = fieldAt(row, 'isPerishable');
      if (perRaw) {
        const b = parseBoolean(perRaw);
        if (b === null)
          issue('invalid_perishable', `Perishable flag '${perRaw}' is not yes/no`, 'isPerishable');
        else rec.isPerishable = b;
      }
      const shelfRaw = fieldAt(row, 'shelfLifeDays');
      if (shelfRaw) {
        const n = parseNumber(shelfRaw);
        if (n === null || !Number.isInteger(n) || n < 0)
          issue(
            'invalid_shelf',
            `Shelf life '${shelfRaw}' must be a whole number of days`,
            'shelfLifeDays',
          );
        else rec.shelfLifeDays = n;
      }
      const qtyRaw = fieldAt(row, 'openingQuantity');
      if (qtyRaw) {
        const n = parseNumber(qtyRaw);
        if (n === null || n < 0)
          issue(
            'invalid_qty',
            `Opening quantity '${qtyRaw}' is not a valid non-negative number`,
            'openingQuantity',
          );
        else rec.openingQuantity = n;
      }

      // --- industry attributes ----------------------------------------
      for (const { f, i } of attrFields) {
        const key = f.slice(5);
        const def = ctx.attrByKey.get(key);
        const raw = (row[i] ?? '').trim();
        if (!def) {
          issue(
            'unknown_attribute',
            `Attribute '${key}' is not defined for this business`,
            `attr:${key}`,
          );
          continue;
        }
        if (!raw) continue;
        // productTypeKeys scoping.
        if (
          def.productTypeKeys?.length &&
          resolvedTypeKey &&
          !def.productTypeKeys.includes(resolvedTypeKey)
        ) {
          issue(
            'attr_type_scope',
            `Attribute '${def.label}' does not apply to product type '${resolvedTypeKey}'`,
            `attr:${key}`,
          );
          continue;
        }
        const coerced = coerceAttribute(def, raw);
        if ('error' in coerced) {
          issue('invalid_attribute', coerced.error, `attr:${key}`);
          continue;
        }
        if (coerced.warning) issue('unresolved_option', coerced.warning, `attr:${key}`);
        if (def.isVariantAxis) {
          rec.variantAttrs[key] = String(coerced.value);
          continue;
        }
        rec.productAttrs[key] = coerced.value;
      }

      // Required attributes declared by the catalog — warn (non-blocking)
      // when applicable to the resolved type but left empty. When the type
      // is unresolved or the attribute is type-scoped elsewhere we cannot
      // prove applicability, so we stay silent rather than false-positive.
      for (const def of ctx.attrDefs) {
        if (!def.isRequired) continue;
        if (def.productTypeKeys?.length) {
          if (!resolvedTypeKey || !def.productTypeKeys.includes(resolvedTypeKey)) continue;
        }
        const filled = def.isVariantAxis
          ? rec.variantAttrs[def.key] !== undefined
          : rec.productAttrs[def.key] !== undefined;
        if (!filled) {
          issue(
            'missing_attribute',
            `Required attribute '${def.label}' has no value`,
            `attr:${def.key}`,
          );
        }
      }

      recs.push(rec);
    });

    // Pass 2 — variant grouping: identical normalized names that carry
    // variant-axis values collapse into ONE product with variants.
    const groups = new Map<string, RowRec[]>();
    for (const rec of recs) {
      const hasAxes = Object.keys(rec.variantAttrs).length > 0;
      const key = hasAxes ? `grp:${normalizeHeader(rec.name)}` : `row:${rec.rowNumber}`;
      const arr = groups.get(key) ?? [];
      arr.push(rec);
      groups.set(key, arr);
    }

    // SKU universe including in-file product SKUs.
    const fileSkus = new Set<string>();
    for (const rec of recs) if (rec.sku) fileSkus.add(rec.sku);

    // Names that formed variant groups — a same-named row WITHOUT variant
    // axes is probably a missing-axis variant, not a new product.
    const variantGroupNames = new Set<string>();
    for (const rec of recs) {
      if (Object.keys(rec.variantAttrs).length > 0 && rec.name) {
        variantGroupNames.add(normalizeHeader(rec.name));
      }
    }

    const rows: ImportRowResult[] = [];
    const groupSummaries: ValidateResult['groups'] = [];
    const usedGeneratedSkus = new Set<string>();
    const seenProductSkus = new Map<string, number>();

    for (const [key, members] of groups) {
      const first = members[0]!;
      const isGroup = members.length > 1 || Object.keys(first.variantAttrs).length > 0;
      const rowNumbers = members.map((m) => m.rowNumber);

      const allIssues = members.flatMap((m) => m.issues);

      // Variant rows resolving to DIFFERENT product types must never merge —
      // grouping is only safe within one type. Pushed before hasError so it
      // blocks the import.
      const memberTypes = new Set(members.map((m) => m.typeKey).filter(Boolean));
      if (memberTypes.size > 1) {
        allIssues.push({
          code: 'conflicting_product_type',
          field: 'productType',
          message: `Rows named '${first.name}' resolve to different product types — split them or fix the Product Type column`,
        });
      }

      const hasError = allIssues.some((i) =>
        [
          'missing_name',
          'missing_sku',
          'invalid_cost',
          'invalid_price',
          'invalid_compare',
          'invalid_perishable',
          'invalid_shelf',
          'invalid_qty',
          'invalid_attribute',
          'unknown_attribute',
          'unresolved_type',
          'duplicate_sku_file',
          'missing_price',
          'attr_type_scope',
          'too_long',
          'conflicting_product_type',
        ].includes(i.code),
      );
      const hasDuplicate = members.some((m) => m.duplicate);
      const excludedHit = members.some((m) => excluded.has(m.rowNumber));

      // Same-named rows that carry no variant axes while siblings do —
      // likely a variant row missing its size/color/shade value.
      if (!isGroup && first.name && variantGroupNames.has(normalizeHeader(first.name))) {
        allIssues.push({
          code: 'possible_variant_missing_axis',
          field: 'name',
          message: `A product named '${first.name}' has variant rows — this row has no variant attribute value and will import as a separate product`,
        });
      }

      // Non-axis product fields that disagree across variant rows — only the
      // first row's value is used, so surface it instead of dropping silently.
      const conflictFields = (['brand', 'category', 'unit', 'description'] as const).filter(
        (f) => new Set(members.map((m) => normalizeHeader(m[f])).filter(Boolean)).size > 1,
      );
      if (conflictFields.length > 0) {
        allIssues.push({
          code: 'group_field_conflict',
          field: conflictFields[0],
          message: `Variant rows disagree on ${conflictFields.join(', ')} — the first row's value is used for the whole product`,
        });
      }

      let status: RowStatus;
      if (excludedHit) status = 'excluded';
      else if (hasError) status = 'error';
      else if (hasDuplicate) status = 'duplicate';
      else if (allIssues.length > 0) status = 'warning';
      else status = 'valid';

      // Variant combination dedupe within the group.
      const combos = new Map<string, number>();
      for (const m of members) {
        const combo = Object.entries(m.variantAttrs)
          .sort()
          .map(([k, v]) => `${k}=${v}`)
          .join('|');
        const prev = combos.get(combo);
        if (prev !== undefined) {
          allIssues.push({
            code: 'duplicate_variant',
            message: `Variant combination duplicates row ${prev}`,
          });
          if (status === 'valid' || status === 'warning') status = 'error';
        } else combos.set(combo, m.rowNumber);
      }

      // Possible duplicate by normalized name (non-blocking — names repeat
      // legitimately across variants and pack sizes).
      if (
        first.name &&
        ctx.existingProductNames.has(normalizeHeader(first.name)) &&
        !hasDuplicate
      ) {
        allIssues.push({
          code: 'possible_duplicate_name',
          message: `A product named '${first.name}' already exists — verify this is not a duplicate`,
        });
        if (status === 'valid') status = 'warning';
      }

      // Resolve product-level SKU.
      let productSku = first.productSku || first.sku;
      if (isGroup) {
        if (!first.productSku) {
          // Deterministic, collision-checked SKU derived from the product
          // name — safe across repeated imports of similar files.
          const base = `IMP-${hashString(normalizeHeader(first.name))}`;
          let candidate = base;
          let suffix = 2;
          while (
            ctx.existingSkus.has(candidate) ||
            fileSkus.has(candidate) ||
            usedGeneratedSkus.has(candidate)
          ) {
            candidate = `${base}-${suffix}`;
            suffix += 1;
          }
          usedGeneratedSkus.add(candidate);
          productSku = candidate;
          allIssues.push({
            code: 'generated_sku',
            field: 'sku',
            message: `Grouped product SKU '${productSku}' was generated — map a Product SKU column or edit before import`,
          });
          if (status === 'valid') status = 'warning';
        }
        if (fileSkus.has(productSku) && productSku !== first.sku) {
          allIssues.push({
            code: 'sku_conflict',
            field: 'sku',
            message: `Product SKU '${productSku}' conflicts with a row SKU`,
          });
          if (status !== 'error') status = 'error';
        }
      } else if (productSku !== first.sku && fileSkus.has(productSku)) {
        // Non-group row whose Product SKU column differs from its SKU and
        // collides with another row's SKU.
        allIssues.push({
          code: 'sku_conflict',
          field: 'sku',
          message: `Product SKU '${productSku}' conflicts with a row SKU`,
        });
        if (status !== 'error') status = 'error';
      }
      // In-file product-SKU duplicates across groups/rows.
      if (productSku) {
        const prevProductSku = seenProductSkus.get(productSku);
        if (prevProductSku !== undefined && prevProductSku !== first.rowNumber) {
          allIssues.push({
            code: 'duplicate_sku_file',
            field: 'sku',
            message: `Product SKU '${productSku}' is also used on row ${prevProductSku}`,
          });
          if (status === 'valid' || status === 'warning') status = 'error';
        } else {
          seenProductSkus.set(productSku, first.rowNumber);
        }
      }
      if (productSku && ctx.existingSkus.has(productSku)) {
        // productSku collides with an existing product/variant SKU.
        allIssues.push({
          code: 'duplicate_sku_existing',
          field: 'sku',
          message: `SKU '${productSku}' already exists in this business`,
        });
        if (status === 'valid' || status === 'warning') status = 'duplicate';
      }

      // Build the canonical product payload for valid/warning rows.
      let product: Record<string, unknown> | undefined;
      if (status === 'valid' || status === 'warning') {
        const typeKey = resolveTypeForGroup(members, ctx);
        const variants = isGroup
          ? members.map((m) => ({
              name: variantName(m, ctx),
              sku: m.sku,
              attributes: m.variantAttrs,
              costPrice: m.costPrice,
              sellingPrice: m.sellingPrice,
            }))
          : undefined;
        product = {
          name: first.name,
          description: first.description || undefined,
          sku: productSku,
          productType: isGroup ? 'VARIANT' : 'STANDARD',
          productTypeKey: typeKey ?? undefined,
          brand: first.brand || undefined,
          categoryId: undefined,
          unit: resolveUnit(first.unit, ctx) ?? 'PIECE',
          costPrice: first.costPrice ?? 0,
          sellingPrice: first.sellingPrice ?? 0,
          compareAtPrice: first.compareAtPrice,
          isPerishable: first.isPerishable,
          shelfLifeDays: first.shelfLifeDays,
          attributes: Object.keys(first.productAttrs).length ? first.productAttrs : undefined,
          variants,
          // Carried for the opening-stock step — never a product field.
          // Rows without a mapped row SKU fall back to the product SKU
          // (resolves to the default variant); variant-group rows whose SKU
          // will be generated server-side are skipped — their real SKU is
          // not knowable at validate time.
          openingQuantities: members
            .filter((m) => m.openingQuantity !== undefined)
            .map((m) => ({
              sku: m.sku || (!isGroup ? productSku : ''),
              quantity: m.openingQuantity,
            }))
            .filter((l) => l.sku !== ''),
        };
        // Re-attach category resolved in pass 1 (stored on rec via closure).
        product.categoryId = categoryFor(first, ctx);
      }

      rows.push({
        rowNumber: first.rowNumber,
        status,
        name: first.name || undefined,
        sku: productSku || first.sku || undefined,
        productTypeKey: resolveTypeForGroup(members, ctx) ?? undefined,
        brand: first.brand || undefined,
        sellingPrice: first.sellingPrice,
        variantCount: isGroup ? members.length : undefined,
        groupKey: isGroup ? key : undefined,
        issues: dedupeIssues(allIssues),
        product,
      });

      if (isGroup) {
        groupSummaries.push({
          key,
          name: first.name,
          rowNumbers,
          variantCount: members.length,
        });
      }
    }

    // Representative row per group for summary counts: groups are keyed by
    // first row number already; count statuses.
    const summary = {
      totalRows: dto.rows.length,
      valid: rows.filter((r) => r.status === 'valid').length,
      warnings: rows.filter((r) => r.status === 'warning').length,
      errors: rows.filter((r) => r.status === 'error').length,
      duplicates: rows.filter((r) => r.status === 'duplicate').length,
      excluded: rows.filter((r) => r.status === 'excluded').length,
      variantRows: rows.filter((r) => (r.variantCount ?? 0) > 1).length,
    };

    return { industry: ctx.industry, summary, rows, groups: groupSummaries };
  }

  // ------------------------------------------------------------- execute

  async execute(
    businessId: string,
    userId: string,
    dto: ValidateRequest & { idempotencyKey?: string },
  ): Promise<ExecuteResult> {
    void userId;
    // Re-validate server-side — the client payload is never trusted.
    const validation = await this.validate(businessId, dto);
    const results: ExecuteResult['results'] = [];
    let created = 0;
    let failed = 0;
    let skipped = 0;

    for (const row of validation.rows) {
      if (!row.product) {
        skipped += 1;
        results.push({
          rowNumber: row.rowNumber,
          status: 'skipped',
          sku: row.sku,
          message: row.status,
        });
        continue;
      }
      try {
        const product = await this.productService.createProduct(businessId, row.product as never);
        created += 1;
        results.push({
          rowNumber: row.rowNumber,
          status: 'created',
          productId: product.id,
          sku: row.sku,
        });
      } catch (err) {
        failed += 1;
        const message = err instanceof Error ? err.message.slice(0, 200) : 'Import failed';
        this.logger.warn(`Import row ${row.rowNumber} failed: ${message}`);
        results.push({
          rowNumber: row.rowNumber,
          status: 'failed',
          sku: row.sku,
          message,
        });
      }
    }

    return {
      summary: {
        totalRows: validation.summary.totalRows,
        created,
        skipped,
        failed,
      },
      results,
    };
  }

  // --------------------------------------------------- opening stock

  /**
   * Optional opening-stock step — completely separate from catalog import.
   * Every line goes through StockLedgerService.applyDelta (RECEIPT movement)
   * inside a transaction; sourceKey uniqueness makes retries safe.
   */
  async postOpeningStock(
    businessId: string,
    branchId: string,
    membershipId: string | null,
    dto: OpeningStockRequest,
  ) {
    const branch = await this.prisma.branch.findUnique({
      where: { businessId_id: { businessId, id: branchId } },
      select: { id: true, isActive: true },
    });
    if (!branch) throw new NotFoundException('Branch not found');
    if (!branch.isActive) throw new BadRequestException('Cannot post stock to an inactive branch');

    const skus = dto.lines.map((l) => l.sku.trim()).filter(Boolean);
    const variants = await this.prisma.productVariant.findMany({
      where: { businessId, sku: { in: skus } },
      select: { id: true, sku: true },
    });
    const bySku = new Map(variants.map((v) => [v.sku, v]));
    // Product SKUs map to their default variant.
    const missing = skus.filter((s) => !bySku.has(s));
    if (missing.length) {
      const products = await this.prisma.product.findMany({
        where: { businessId, sku: { in: missing } },
        select: {
          sku: true,
          variants: { where: { isDefault: true }, select: { id: true }, take: 1 },
        },
      });
      for (const p of products) {
        const dv = p.variants[0];
        if (dv) bySku.set(p.sku, { id: dv.id, sku: p.sku });
      }
    }

    const key = (dto.key ?? '').slice(0, 60) || 'manual';
    // referenceId is a @db.Uuid column — one deterministic-ish UUID per call.
    const referenceId = randomUUID();
    const results: { sku: string; status: 'posted' | 'duplicate' | 'failed'; message?: string }[] =
      [];

    for (const line of dto.lines) {
      const sku = line.sku.trim();
      const variant = bySku.get(sku);
      const qty = Number(line.quantity);
      if (!variant) {
        results.push({ sku, status: 'failed', message: 'SKU not found' });
        continue;
      }
      if (!Number.isFinite(qty) || qty <= 0) {
        results.push({ sku, status: 'failed', message: 'Quantity must be a positive number' });
        continue;
      }
      if (qty > 1e9) {
        results.push({ sku, status: 'failed', message: 'Quantity is too large' });
        continue;
      }
      const sourceKey = `pimport:${branchId}:${variant.id}:${key}`.slice(0, 160);
      try {
        await this.prisma.$transaction(async (tx) => {
          await this.stockLedger.applyDelta(tx, {
            businessId,
            branchId,
            variantId: variant.id,
            delta: qty,
            type: 'RECEIPT',
            referenceType: 'PRODUCT_IMPORT_STOCK',
            referenceId,
            reason: 'Opening stock from product import',
            sourceKey,
            actorMembershipId: membershipId,
          });
        });
        results.push({ sku, status: 'posted' });
      } catch (err) {
        const isDup = err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
        if (isDup) {
          results.push({ sku, status: 'duplicate' });
        } else {
          this.logger.warn(`Opening stock failed for ${sku}: ${(err as Error).message}`);
          results.push({ sku, status: 'failed', message: 'Could not post stock' });
        }
      }
    }
    return { results };
  }

  // ------------------------------------------------------------- template

  /**
   * Downloadable import template generated from INDUSTRY_REFERENCE — the
   * same authoritative data the catalog seed uses, so templates can never
   * drift from the real product types/attributes.
   */
  async template(businessId: string, format: 'csv' | 'xlsx') {
    const ctx = await this.loadContext(businessId);
    const ref = INDUSTRY_REFERENCE[ctx.industry];

    const headers = [
      'Product Name*',
      'SKU',
      'Product SKU',
      'Product Type',
      'Brand',
      'Category',
      'Unit',
      'Cost Price',
      'Selling Price*',
      'Compare At Price',
      'Description',
      'Is Perishable',
      'Shelf Life Days',
      ...ref.attributeDefinitions.map((d) => d.label),
      'Opening Quantity',
    ];

    // Example rows from real templates — names/types/SKUs only. Each row
    // carries a SKU so the sample file validates out of the box.
    const examples = ref.templates
      .slice(0, 3)
      .map((t, i) => [
        t.name,
        `${t.key.toUpperCase().replace(/[^A-Z0-9]+/g, '-')}-${String(i + 1).padStart(2, '0')}`,
        '',
        t.typeKey ? (ref.productTypes.find((pt) => pt.key === t.typeKey)?.name ?? '') : '',
        '',
        t.categoryKey ?? '',
        t.unitCode ?? '',
        '',
        '',
        '',
        t.description ?? '',
        '',
        '',
        ...ref.attributeDefinitions.map((d) => t.attributes?.[d.key] ?? ''),
        '',
      ]);

    if (format === 'csv') {
      const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
      const lines = [headers, ...examples].map((r) => r.map(esc).join(','));
      return {
        contentType: 'text/csv; charset=utf-8',
        fileName: `modern-manage-import-${ctx.industry.toLowerCase()}.csv`,
        body: '﻿' + lines.join('\r\n'),
      };
    }

    const ExcelJS = await import('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Products');
    ws.addRow(headers);
    ws.getRow(1).font = { bold: true };
    for (const ex of examples) ws.addRow(ex);
    const notes = wb.addWorksheet('Instructions');
    notes.addRow(['Column', 'Notes']);
    notes.addRow(['Product Name / Selling Price', 'Required (*)']);
    notes.addRow([
      'SKU / Product SKU',
      'At least one is required. SKU = row/variant code; Product SKU = shared code for variant rows of one product',
    ]);
    notes.addRow(['Product Type', `One of: ${ref.productTypes.map((t) => t.name).join(', ')}`]);
    notes.addRow(['Product SKU', 'Required only when multiple rows form one variant product']);
    notes.addRow([
      'Opening Quantity',
      'NOT imported as stock — use the separate opening-stock step',
    ]);
    notes.addRow([
      'Variant attributes',
      'Rows sharing Product Name + variant attributes become one product with variants',
    ]);
    const buffer = await wb.xlsx.writeBuffer();
    return {
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fileName: `modern-manage-import-${ctx.industry.toLowerCase()}.xlsx`,
      body: Buffer.from(buffer as ArrayBuffer),
    };
  }
}

// ---------------------------------------------------------------- helpers

function dedupeIssues(issues: RowIssue[]): RowIssue[] {
  const seen = new Set<string>();
  return issues.filter((i) => {
    const k = `${i.code}|${i.field ?? ''}|${i.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

type CoercedAttribute = { value: string | number | boolean; warning?: string } | { error: string };

function coerceAttribute(
  def: { dataType: string; label: string; options?: { value: string; label: string }[] },
  raw: string,
): CoercedAttribute {
  switch (def.dataType) {
    case 'NUMBER': {
      const n = parseNumber(raw);
      return n === null ? { error: `${def.label} must be a number` } : { value: n };
    }
    case 'BOOLEAN': {
      const b = parseBoolean(raw);
      return b === null ? { error: `${def.label} must be yes/no` } : { value: b };
    }
    case 'DATE': {
      const d = new Date(raw);
      return Number.isNaN(d.getTime()) ? { error: `${def.label} must be a date` } : { value: raw };
    }
    case 'SELECT': {
      const opts = def.options ?? [];
      const norm = normalizeHeader(raw);
      const match = opts.find(
        (o) => normalizeHeader(o.value) === norm || normalizeHeader(o.label) === norm,
      );
      if (match) return { value: match.value };
      // The product form allows custom SELECT values — keep the raw text but
      // surface it as an unresolved option so the user can correct it.
      return {
        value: raw,
        warning: `${def.label} value '${raw}' is not an allowed option — stored as a custom value`,
      };
    }
    case 'MULTI_SELECT': {
      const opts = def.options ?? [];
      const parts = raw
        .split(/[,;|]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const values: string[] = [];
      const unmatched: string[] = [];
      for (const p of parts) {
        const norm = normalizeHeader(p);
        const match = opts.find(
          (o) => normalizeHeader(o.value) === norm || normalizeHeader(o.label) === norm,
        );
        if (match) values.push(match.value);
        else {
          values.push(p);
          unmatched.push(p);
        }
      }
      // Matches the product form convention: multi-select persists as a
      // comma-separated string in the attribute map.
      return {
        value: values.join(', '),
        warning: unmatched.length
          ? `${def.label} values [${unmatched.join(', ')}] are not allowed options — stored as custom values`
          : undefined,
      };
    }
    default:
      return { value: raw };
  }
}

function resolveTypeForGroup(
  members: { productTypeKey: string }[],
  ctx: CatalogContext,
): string | null {
  for (const m of members) {
    if (!m.productTypeKey) continue;
    const norm = normalizeHeader(m.productTypeKey);
    const match =
      ctx.typeKeys.get(m.productTypeKey.trim()) ??
      ctx.typeKeys.get(
        [...ctx.typeKeys.keys()].find(
          (k) => normalizeHeader(ctx.typeKeys.get(k)!.name) === norm || normalizeHeader(k) === norm,
        ) ?? '',
      );
    if (match) return match.key;
  }
  return null;
}

function variantName(rec: { variantAttrs: Record<string, string> }, ctx?: CatalogContext): string {
  const parts = Object.entries(rec.variantAttrs).map(
    ([k, v]) => `${ctx?.attrByKey.get(k)?.label ?? k}: ${v}`,
  );
  return parts.join(', ').slice(0, 200) || 'Variant';
}

/** Attribute matchers expose BOTH key and label so either spelling hits. */
function attrMatchers(ctx: CatalogContext) {
  return ctx.attrDefs.flatMap((d) => {
    const base = { key: d.key, label: d.label, isVariantAxis: d.isVariantAxis };
    const out = [{ ...base, normalized: d.normalizedKey }];
    if (d.normalizedLabel !== d.normalizedKey) {
      out.push({ ...base, normalized: d.normalizedLabel });
    }
    return out.filter((m) => m.normalized);
  });
}

/** Small stable string hash (djb2) for generated SKUs. */
function hashString(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36).toUpperCase().padStart(6, '0');
}

function resolveUnit(raw: string, ctx: CatalogContext): string | undefined {
  if (!raw) return undefined;
  const norm = normalizeHeader(raw);
  return ctx.units.find((u) => u.normalized === norm)?.code ?? raw.trim();
}

function categoryFor(rec: { category: string }, ctx: CatalogContext): string | undefined {
  if (!rec.category) return undefined;
  const norm = normalizeHeader(rec.category);
  return ctx.categories.find((c) => c.normalized === norm || normalizeHeader(c.slug) === norm)?.id;
}
