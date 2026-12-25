import {
  isImportField,
  normalizeHeader,
  resolveMapping,
  suggestField,
  type ImportField,
} from './import-mapping';

const cols = (headers: string[]) =>
  headers.map((header, index) => ({ index, header, samples: [] as string[] }));

const noAttrs: { normalized: string; key: string; label: string; isVariantAxis: boolean }[] = [];

describe('normalizeHeader', () => {
  it('lowercases, strips accents and punctuation', () => {
    expect(normalizeHeader('  Net Weight (kg) ')).toBe('netweightkg');
    expect(normalizeHeader('Café naïve')).toBe('cafenaive');
    expect(normalizeHeader('Product_Name')).toBe('productname');
  });
});

describe('suggestField', () => {
  it('maps common synonyms deterministically', () => {
    expect(suggestField('Item', [], noAttrs).field).toBe('name');
    expect(suggestField('Item Code', [], noAttrs).field).toBe('sku');
    expect(suggestField('Buying Price', [], noAttrs).field).toBe('costPrice');
    expect(suggestField('Retail Price', [], noAttrs).field).toBe('sellingPrice');
    expect(suggestField('Qty', [], noAttrs).field).toBe('openingQuantity');
  });

  it('never maps barcode columns to anything but ignore', () => {
    for (const h of ['Barcode', 'EAN', 'UPC', 'GTIN']) {
      expect(suggestField(h, [], noAttrs).field).toBe('ignore');
    }
  });

  it('matches attribute definitions by key or label', () => {
    const attrs = [
      { normalized: 'size', key: 'size', label: 'Size', isVariantAxis: true },
      { normalized: 'netweight', key: 'netWeight', label: 'Net Weight', isVariantAxis: false },
      { normalized: 'skintype', key: 'skinType', label: 'Skin Type', isVariantAxis: false },
    ];
    expect(suggestField('Size', [], attrs).field).toBe('attr:size');
    expect(suggestField('Net Weight', [], attrs).field).toBe('attr:netWeight');
    // 'Skin Category' reaches skinType via the attribute-header alias.
    expect(suggestField('Skin Category', [], attrs).field).toBe('attr:skinType');
  });

  it('returns ignore with low confidence for unknown headers', () => {
    const s = suggestField('Zzz Unknown', [], noAttrs);
    expect(s.field).toBe('ignore');
    expect(s.confidence).toBe('low');
  });

  it('matches attribute headers through spelling aliases', () => {
    const attrs = [
      { normalized: 'color', key: 'color', label: 'Color', isVariantAxis: true },
      { normalized: 'material', key: 'material', label: 'Material', isVariantAxis: false },
      { normalized: 'skintype', key: 'skinType', label: 'Skin Type', isVariantAxis: false },
    ];
    expect(suggestField('Colour', [], attrs).field).toBe('attr:color');
    expect(suggestField('Fabric', [], attrs).field).toBe('attr:material');
    expect(suggestField('Skin Category', [], attrs).field).toBe('attr:skinType');
  });

  it('prefers a literal attribute match over an alias', () => {
    const attrs = [
      { normalized: 'fabric', key: 'fabric', label: 'Fabric', isVariantAxis: false },
      { normalized: 'material', key: 'material', label: 'Material', isVariantAxis: false },
    ];
    expect(suggestField('Fabric', [], attrs).field).toBe('attr:fabric');
  });
});

describe('resolveMapping', () => {
  it('uses user mapping over suggestions', () => {
    const { fields } = resolveMapping(cols(['Foo', 'Bar']), ['name', null], noAttrs);
    expect(fields[0]).toBe('name');
    // null falls back to the suggestion for 'Bar' → ignore
    expect(fields[1]).toBe('ignore');
  });

  it('rejects unknown field strings as ignore', () => {
    const { fields, notes } = resolveMapping(cols(['A']), ['bogus-field'], noAttrs);
    expect(fields[0]).toBe('ignore');
    expect(notes[0]!.note).toContain('Unknown mapping');
  });

  it('rejects bare attr: prefixes', () => {
    const { fields } = resolveMapping(cols(['A']), ['attr:'], noAttrs);
    expect(fields[0]).toBe('ignore');
  });

  it('enforces singleton uniqueness — first claim wins', () => {
    const { fields, notes } = resolveMapping(
      cols(['Product Name', 'Item', 'Other']),
      ['name', 'name', 'name'],
      noAttrs,
    );
    expect(fields).toEqual(['name', 'ignore', 'ignore']);
    expect(notes.length).toBe(2);
  });

  it('allows multiple attr: mappings', () => {
    const { fields } = resolveMapping(cols(['A', 'B']), ['attr:size', 'attr:color'], noAttrs);
    expect(fields).toEqual(['attr:size', 'attr:color']);
  });

  it('keeps only the first column claiming the same attribute', () => {
    const { fields, notes } = resolveMapping(
      cols(['Colour', 'Color Shade']),
      ['attr:color', 'attr:color'],
      noAttrs,
    );
    expect(fields).toEqual(['attr:color', 'ignore']);
    expect(notes[0]!.note).toContain('Duplicate attribute');
  });
});

describe('isImportField', () => {
  it('accepts canonical fields and attr: keys', () => {
    const ok: ImportField[] = ['name', 'sku', 'ignore', 'attr:netWeight'];
    for (const f of ok) expect(isImportField(f)).toBe(true);
    expect(isImportField('attr:')).toBe(false);
    expect(isImportField('')).toBe(false);
    expect(isImportField('hack')).toBe(false);
  });
});
