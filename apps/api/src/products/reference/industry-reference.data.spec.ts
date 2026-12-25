import { AttributeDataType, BusinessType } from '@prisma/client';
import { INDUSTRY_REFERENCE } from './industry-reference.data';

const INDUSTRIES = Object.keys(INDUSTRY_REFERENCE) as BusinessType[];

describe('INDUSTRY_REFERENCE attribute definitions', () => {
  it.each(INDUSTRIES)('%s: every def key is unique', (industry) => {
    const keys = INDUSTRY_REFERENCE[industry].attributeDefinitions.map((d) => d.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it.each(INDUSTRIES)(
    '%s: SELECT/MULTI_SELECT defs carry options; productTypeKeys reference valid types',
    (industry) => {
      const ref = INDUSTRY_REFERENCE[industry];
      const typeKeys = new Set(ref.productTypes.map((t) => t.key));
      for (const def of ref.attributeDefinitions) {
        if (
          def.dataType === AttributeDataType.SELECT ||
          def.dataType === AttributeDataType.MULTI_SELECT
        ) {
          expect((def.options ?? []).length).toBeGreaterThan(0);
        }
        for (const key of def.productTypeKeys ?? []) {
          expect(typeKeys.has(key)).toBe(true);
        }
      }
    },
  );

  it('covers the structured dropdown attributes per industry', () => {
    const byKey = (industry: BusinessType) =>
      new Map(INDUSTRY_REFERENCE[industry].attributeDefinitions.map((d) => [d.key, d]));

    const grocery = byKey('GROCERY');
    for (const key of ['weight', 'volume', 'packaging', 'perishable', 'storage']) {
      expect(grocery.get(key)?.dataType).not.toBe(AttributeDataType.TEXT);
    }
    expect(grocery.get('storage')?.dataType).toBe(AttributeDataType.MULTI_SELECT);

    const cosmetics = byKey('COSMETICS');
    for (const key of [
      'volume',
      'weight',
      'skinType',
      'shade',
      'spf',
      'packaging',
      'hairType',
      'finish',
      'fragranceType',
      'intendedUse',
    ]) {
      expect(cosmetics.get(key)).toBeDefined();
      expect(cosmetics.get(key)?.dataType).not.toBe(AttributeDataType.TEXT);
    }
    expect(cosmetics.get('skinType')?.dataType).toBe(AttributeDataType.MULTI_SELECT);
    expect(cosmetics.get('intendedUse')?.dataType).toBe(AttributeDataType.MULTI_SELECT);
    expect(cosmetics.get('hairType')?.dataType).toBe(AttributeDataType.MULTI_SELECT);

    // Pharmacy medicine attributes are scoped away from device/consumable types.
    const pharmacy = byKey('PHARMACY');
    expect(pharmacy.get('strength')?.productTypeKeys).toContain('tablets');
    expect(pharmacy.get('strength')?.productTypeKeys).not.toContain('medical-devices');
    expect(pharmacy.get('storage')?.dataType).toBe(AttributeDataType.MULTI_SELECT);

    // Fashion shoe sizes only apply to footwear.
    const fashion = byKey('FASHION');
    expect(fashion.get('shoeSize')?.productTypeKeys).toEqual(['footwear']);
    expect(fashion.get('material')?.dataType).toBe(AttributeDataType.MULTI_SELECT);
  });
});
