/* eslint-disable @typescript-eslint/no-explicit-any -- Prisma mocks in unit tests */
import { ProductImportService } from './product-import.service';

/**
 * ProductImportService.validate regression tests — focused on the SKU
 * requirement: a row is valid when EITHER the row/variant SKU or the
 * Product SKU column supplies a code (previously a file with only a
 * "Product SKU" column failed every row with "SKU is required" while the
 * preview still displayed the SKU value).
 */

function makePrisma() {
  return {
    business: {
      findUnique: jest.fn(async () => ({ type: 'FASHION' })),
    },
    industryProductType: {
      findMany: jest.fn(async () => [
        { key: 'shirts-tops', name: 'Shirts & Tops' },
        { key: 'trousers-jeans', name: 'Trousers & Jeans' },
      ]),
    },
    attributeDefinition: { findMany: jest.fn(async () => []) },
    category: { findMany: jest.fn(async () => []) },
    unit: {
      findMany: jest.fn(async () => [{ code: 'PIECE', name: 'Piece' }]),
    },
    brand: { findMany: jest.fn(async () => []) },
    industryBrandReference: { findMany: jest.fn(async () => []) },
    product: { findMany: jest.fn(async () => []) },
    productVariant: { findMany: jest.fn(async () => []) },
  } as any;
}

function makeService() {
  const prisma = makePrisma();
  const productService = { createProduct: jest.fn() };
  const stockLedger = { applyDelta: jest.fn() };
  const service = new ProductImportService(prisma, productService as any, stockLedger as any);
  return { service, prisma };
}

const NAME_COL = { index: 0, header: 'Product Name', samples: ['Cotton T-Shirt'] };
const PRODUCT_SKU_COL = { index: 1, header: 'Product SKU', samples: ['CT-001'] };
const PRICE_COL = { index: 2, header: 'Selling Price', samples: ['450'] };

function dto(columns: any[], mapping: (string | null)[], rows: string[][]) {
  return { columns, mapping, rows };
}

describe('ProductImportService.validate — SKU requirement', () => {
  it('accepts a row that only maps Product SKU (no row SKU)', async () => {
    const { service } = makeService();
    const result = await service.validate(
      'biz-1',
      dto(
        [NAME_COL, PRODUCT_SKU_COL, { ...PRICE_COL, index: 2 }],
        ['name', 'productSku', 'sellingPrice'],
        [['Cotton T-Shirt', 'CT-001', '450']],
      ),
    );
    expect(result.rows).toHaveLength(1);
    const row = result.rows[0]!;
    expect(row.issues.some((i) => i.code === 'missing_sku')).toBe(false);
    expect(row.status).not.toBe('error');
    expect(row.sku).toBe('CT-001');
    expect(row.product?.sku).toBe('CT-001');
  });

  it('still requires at least one SKU column value per row', async () => {
    const { service } = makeService();
    const result = await service.validate(
      'biz-1',
      dto(
        [NAME_COL, { index: 1, header: 'Ignored', samples: [] }, PRICE_COL],
        ['name', 'ignore', 'sellingPrice'],
        [['Cotton T-Shirt', 'x', '450']],
      ),
    );
    const row = result.rows[0]!;
    expect(row.status).toBe('error');
    expect(row.issues.some((i) => i.code === 'missing_sku')).toBe(true);
  });

  it('flags two different products sharing one Product SKU', async () => {
    const { service } = makeService();
    const result = await service.validate(
      'biz-1',
      dto(
        [NAME_COL, PRODUCT_SKU_COL, PRICE_COL],
        ['name', 'productSku', 'sellingPrice'],
        [
          ['Cotton T-Shirt', 'CT-001', '450'],
          ['Polo Shirt', 'CT-001', '650'],
        ],
      ),
    );
    // Second row's product SKU collides with the first → error, not silent.
    expect(result.rows[1]!.status).toBe('error');
    expect(
      result.rows[1]!.issues.some((i) => i.code === 'duplicate_sku_file'),
    ).toBe(true);
  });
});
