/**
 * Deterministic column-mapping suggestions for product import.
 *
 * Every suggestion carries a confidence + human-readable reason so the UI
 * can show WHY a column was mapped. Nothing here is authoritative — the
 * user confirms the final mapping and the server re-validates everything.
 */

export type ImportField =
  | 'name'
  | 'description'
  | 'sku'
  | 'productSku'
  | 'productType'
  | 'brand'
  | 'category'
  | 'unit'
  | 'costPrice'
  | 'sellingPrice'
  | 'compareAtPrice'
  | 'isPerishable'
  | 'shelfLifeDays'
  | 'openingQuantity'
  | 'ignore'
  | `attr:${string}`;

export type MappingConfidence = 'high' | 'medium' | 'low';

export interface FieldSuggestion {
  field: ImportField;
  confidence: MappingConfidence;
  reason: string;
}

export interface ColumnSuggestion {
  index: number;
  header: string;
  samples: string[];
  suggestion: FieldSuggestion;
}

/** Lowercase, strip accents/punctuation — "Net Weight" → "netweight". */
export function normalizeHeader(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

/** Synonym table: normalized header → canonical field. */
const HEADER_SYNONYMS: Record<string, { field: ImportField; confidence: MappingConfidence }> = {
  // Product identity
  item: { field: 'name', confidence: 'high' },
  itemname: { field: 'name', confidence: 'high' },
  product: { field: 'name', confidence: 'medium' },
  productname: { field: 'name', confidence: 'high' },
  producttitle: { field: 'name', confidence: 'high' },
  name: { field: 'name', confidence: 'high' },
  title: { field: 'name', confidence: 'medium' },
  goodsname: { field: 'name', confidence: 'medium' },
  description: { field: 'description', confidence: 'high' },
  desc: { field: 'description', confidence: 'high' },
  productdescription: { field: 'description', confidence: 'high' },
  details: { field: 'description', confidence: 'medium' },
  // SKU
  sku: { field: 'sku', confidence: 'high' },
  skuid: { field: 'sku', confidence: 'high' },
  productsku: { field: 'productSku', confidence: 'high' },
  parentsku: { field: 'productSku', confidence: 'high' },
  stylecode: { field: 'productSku', confidence: 'medium' },
  model: { field: 'productSku', confidence: 'low' },
  modelno: { field: 'productSku', confidence: 'low' },
  itemcode: { field: 'sku', confidence: 'high' },
  productcode: { field: 'sku', confidence: 'high' },
  code: { field: 'sku', confidence: 'medium' },
  itemno: { field: 'sku', confidence: 'medium' },
  itemnumber: { field: 'sku', confidence: 'medium' },
  stockcode: { field: 'sku', confidence: 'medium' },
  medicinename: { field: 'name', confidence: 'high' },
  drugname: { field: 'name', confidence: 'medium' },
  // Classification
  type: { field: 'productType', confidence: 'medium' },
  producttype: { field: 'productType', confidence: 'high' },
  itemtype: { field: 'productType', confidence: 'high' },
  categorytype: { field: 'productType', confidence: 'low' },
  brand: { field: 'brand', confidence: 'high' },
  brandname: { field: 'brand', confidence: 'high' },
  make: { field: 'brand', confidence: 'low' },
  manufacturer: { field: 'brand', confidence: 'low' },
  category: { field: 'category', confidence: 'medium' },
  productcategory: { field: 'category', confidence: 'high' },
  group: { field: 'category', confidence: 'low' },
  department: { field: 'category', confidence: 'low' },
  dept: { field: 'category', confidence: 'low' },
  section: { field: 'category', confidence: 'low' },
  // Unit
  unit: { field: 'unit', confidence: 'high' },
  uom: { field: 'unit', confidence: 'high' },
  unitofmeasure: { field: 'unit', confidence: 'high' },
  // Prices
  cost: { field: 'costPrice', confidence: 'high' },
  costprice: { field: 'costPrice', confidence: 'high' },
  purchaseprice: { field: 'costPrice', confidence: 'high' },
  buyingprice: { field: 'costPrice', confidence: 'high' },
  purchasecost: { field: 'costPrice', confidence: 'high' },
  costetb: { field: 'costPrice', confidence: 'medium' },
  cp: { field: 'costPrice', confidence: 'low' },
  price: { field: 'sellingPrice', confidence: 'medium' },
  sellingprice: { field: 'sellingPrice', confidence: 'high' },
  sellprice: { field: 'sellingPrice', confidence: 'high' },
  retailprice: { field: 'sellingPrice', confidence: 'high' },
  saleprice: { field: 'sellingPrice', confidence: 'high' },
  rsp: { field: 'sellingPrice', confidence: 'medium' },
  mrp: { field: 'sellingPrice', confidence: 'low' },
  compareatprice: { field: 'compareAtPrice', confidence: 'high' },
  compareprice: { field: 'compareAtPrice', confidence: 'medium' },
  wasprice: { field: 'compareAtPrice', confidence: 'medium' },
  originalprice: { field: 'compareAtPrice', confidence: 'low' },
  // Grocery fields
  perishable: { field: 'isPerishable', confidence: 'high' },
  shelflife: { field: 'shelfLifeDays', confidence: 'medium' },
  shelflifedays: { field: 'shelfLifeDays', confidence: 'high' },
  expirydays: { field: 'shelfLifeDays', confidence: 'low' },
  // Opening stock candidates — NEVER product fields.
  qty: { field: 'openingQuantity', confidence: 'high' },
  quantity: { field: 'openingQuantity', confidence: 'medium' },
  stock: { field: 'openingQuantity', confidence: 'high' },
  openingqty: { field: 'openingQuantity', confidence: 'high' },
  openingstock: { field: 'openingQuantity', confidence: 'high' },
  openingbalance: { field: 'openingQuantity', confidence: 'high' },
  openingquantity: { field: 'openingQuantity', confidence: 'high' },
  available: { field: 'openingQuantity', confidence: 'low' },
  onhand: { field: 'openingQuantity', confidence: 'low' },
  pieces: { field: 'openingQuantity', confidence: 'low' },
  // Explicitly unsupported — barcode is never imported.
  barcode: { field: 'ignore', confidence: 'high' },
  ean: { field: 'ignore', confidence: 'high' },
  upc: { field: 'ignore', confidence: 'high' },
  gtin: { field: 'ignore', confidence: 'high' },
  image: { field: 'ignore', confidence: 'high' },
  photo: { field: 'ignore', confidence: 'high' },
  picture: { field: 'ignore', confidence: 'high' },
};

/**
 * Attribute-header aliases — normalized header → normalized attribute key.
 * Checked AFTER the literal normalized match, so an attribute literally
 * named 'fabric' still beats the 'material' alias. Only spelling/semantic
 * equivalents that real spreadsheets use; never invents attributes.
 */
const ATTR_HEADER_SYNONYMS: Record<string, string> = {
  colour: 'color',
  fabric: 'material',
  skincategory: 'skintype',
};

/** Fields that may only be mapped once — first claim wins, later dupes → ignore. */
const SINGLETON_FIELDS = new Set<ImportField>([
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
]);

const PLAIN_FIELDS = new Set<string>([...SINGLETON_FIELDS, 'ignore']);

/** Runtime guard — request bodies are untyped JSON, so never trust the cast. */
export function isImportField(value: string): value is ImportField {
  return PLAIN_FIELDS.has(value) || (value.startsWith('attr:') && value.length > 5);
}
export function isSingletonField(field: ImportField): boolean {
  return SINGLETON_FIELDS.has(field);
}

/**
 * Suggest a canonical field for one column header.
 * `attributeMatchers` are pre-normalized attribute keys/labels supplied by
 * the caller (they depend on the business's catalog, so they live outside
 * this module's static table).
 */
export function suggestField(
  header: string,
  samples: string[],
  attributeMatchers: { normalized: string; key: string; label: string; isVariantAxis: boolean }[],
): FieldSuggestion {
  const norm = normalizeHeader(header);
  if (!norm) {
    return { field: 'ignore', confidence: 'low', reason: 'Empty or unreadable header' };
  }

  const direct = HEADER_SYNONYMS[norm];
  if (direct) {
    return {
      field: direct.field,
      confidence: direct.confidence,
      reason: `Header "${header}" matches a known synonym`,
    };
  }

  // Attribute match: normalized header equals a normalized attribute key or
  // label, or the header contains it ("Net Weight (kg)" → netweight).
  const aliasNorm = ATTR_HEADER_SYNONYMS[norm] ?? norm;
  let best: { key: string; label: string; isVariantAxis: boolean; score: number } | null = null;
  for (const a of attributeMatchers) {
    if (!a.normalized) continue;
    let score = 0;
    if (norm === a.normalized) score = 100;
    else if (aliasNorm !== norm && aliasNorm === a.normalized) score = 90;
    else if (
      norm.includes(a.normalized) ||
      a.normalized.includes(norm) ||
      aliasNorm.includes(a.normalized) ||
      a.normalized.includes(aliasNorm)
    ) {
      score = 60;
    }
    if (score > (best?.score ?? 0)) best = { ...a, score };
  }
  if (best) {
    return {
      field: `attr:${best.key}`,
      confidence: best.score >= 100 ? 'high' : 'medium',
      reason: `Header matches attribute "${best.label}"`,
    };
  }

  // Sample-value heuristics for ambiguous headers.
  const joined = samples.slice(0, 5).join(' ').toLowerCase();
  if (
    /\b(size|color|colour|shade|material|fabric|scent)\b/.test(joined) &&
    /\b(size|color|colour|shade)\b/.test(norm)
  ) {
    return {
      field: 'ignore',
      confidence: 'low',
      reason: 'Looks like a variant attribute — map it to an attribute column manually',
    };
  }

  return {
    field: 'ignore',
    confidence: 'low',
    reason: 'No confident match — column will be ignored unless mapped',
  };
}

/**
 * Resolve the final per-column field from user mapping + suggestions.
 * Enforces singleton uniqueness deterministically: the first column (left to
 * right) claiming a singleton field keeps it; later claims become 'ignore'
 * with a warning surfaced to the UI.
 */
export function resolveMapping(
  columns: { index: number; header: string; samples: string[] }[],
  userMapping: (string | null)[],
  attributeMatchers: { normalized: string; key: string; label: string; isVariantAxis: boolean }[],
): { fields: ImportField[]; notes: { index: number; note: string }[] } {
  const fields: ImportField[] = [];
  const notes: { index: number; note: string }[] = [];
  const claimed = new Set<ImportField>();
  const claimedAttrs = new Set<string>();

  columns.forEach((col, i) => {
    const chosen = userMapping[i] ?? null;
    const suggestion = suggestField(col.header, col.samples, attributeMatchers);
    let field: ImportField;
    if (chosen === null || chosen === undefined) {
      field = suggestion.field;
    } else if (isImportField(chosen)) {
      field = chosen;
    } else {
      notes.push({ index: col.index, note: `Unknown mapping '${chosen}' — column ignored` });
      field = 'ignore';
    }

    // Attribute fields are not singletons, but two columns claiming the same
    // attribute key would silently overwrite each other — keep the first.
    if (field.startsWith('attr:')) {
      if (claimedAttrs.has(field)) {
        notes.push({
          index: col.index,
          note: `Duplicate attribute mapping '${field}' — column ignored`,
        });
        field = 'ignore';
      } else {
        claimedAttrs.add(field);
      }
    }

    if (isSingletonField(field)) {
      if (claimed.has(field)) {
        notes.push({ index: col.index, note: `Duplicate mapping for '${field}' — column ignored` });
        field = 'ignore';
      } else {
        claimed.add(field);
      }
    }
    fields.push(field);
  });
  return { fields, notes };
}
