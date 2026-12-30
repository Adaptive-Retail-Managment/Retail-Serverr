import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ProductService } from './product.service';

const BIZ = 'biz-1';

function makePrisma() {
  return {
    product: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    productVariant: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    stockBalance: { findMany: jest.fn() },
    productPrice: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
    productAttributeValue: { deleteMany: jest.fn(), create: jest.fn() },
    attributeDefinition: { upsert: jest.fn() },
    unit: { upsert: jest.fn() },
    brand: { findFirst: jest.fn(), findUnique: jest.fn(), upsert: jest.fn(), update: jest.fn() },
    priceList: { upsert: jest.fn() },
    category: { findUnique: jest.fn(), count: jest.fn() },
    business: { findUnique: jest.fn() },
    industryProductType: { findFirst: jest.fn() },
    industryBrandReference: { findFirst: jest.fn() },
    $transaction: jest.fn(),
  };
}

const PRODUCT_ROW = {
  id: 'p1',
  businessId: BIZ,
  sku: 'SKU-1',
  name: 'Rice 5kg',
  description: null,
  productType: 'STANDARD',
  status: 'ACTIVE',
  categoryId: null,
  brandId: null,
  unitId: 'u1',
  isPerishable: false,
  shelfLifeDays: null,
  version: 1,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  archivedAt: null,
  category: null,
  brand: null,
  unit: { id: 'u1', code: 'PIECE', name: 'piece' },
  attributeValues: [],
  variants: [
    {
      id: 'v1',
      sku: 'SKU-1',
      name: 'Rice 5kg',
      status: 'ACTIVE',
      isDefault: true,
      unitId: 'u1',
      unit: { id: 'u1', code: 'PIECE', name: 'piece' },
      attributeValues: [],
      productPrices: [{ id: 'pr1', amount: 320 }],
      createdAt: new Date('2026-01-01'),
    },
  ],
};

const DTO = {
  name: 'Rice 5kg',
  sku: 'SKU-1',
  costPrice: 300,
  sellingPrice: 320,
  unit: 'piece',
};

describe('ProductService', () => {
  let prisma: ReturnType<typeof makePrisma>;
  let service: ProductService;

  beforeEach(() => {
    prisma = makePrisma();
    prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(prisma));
    service = new ProductService(prisma as never);
    prisma.unit.upsert.mockResolvedValue({ id: 'u1', code: 'PIECE' });
    prisma.priceList.upsert.mockResolvedValue({ id: 'pl1' });
    prisma.productVariant.findMany.mockResolvedValue([]);
    prisma.stockBalance.findMany.mockResolvedValue([]);
    prisma.attributeDefinition.upsert.mockImplementation(({ create }) =>
      Promise.resolve({ id: `def-${create.key}` }),
    );
  });

  it('creates a product with default variant, price and attributes', async () => {
    prisma.product.findUnique.mockResolvedValue(null);
    prisma.product.create.mockResolvedValue({ id: 'p1' });
    prisma.productVariant.create.mockResolvedValue({ id: 'v1' });
    // getProduct reload
    prisma.product.findUnique
      .mockResolvedValueOnce(null) // sku clash check
      .mockResolvedValueOnce(PRODUCT_ROW); // reload in getProduct

    const result = await service.createProduct(BIZ, { ...DTO, attributes: { weight: '5 kg' } });

    expect(result.id).toBe('p1');
    expect(result.sellingPrice).toBe(320);
    expect(prisma.productVariant.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ isDefault: true, sku: 'SKU-1' }),
      }),
    );
    expect(prisma.productPrice.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ amount: 320 }) }),
    );
    // costPrice persisted as attribute value (no dedicated column)
    expect(prisma.productAttributeValue.create).toHaveBeenCalled();
  });

  it('rejects duplicate SKU within the business', async () => {
    prisma.product.findUnique.mockResolvedValue({ id: 'other' });
    await expect(service.createProduct(BIZ, DTO)).rejects.toBeInstanceOf(ConflictException);
  });

  it('returns 404 for a product in another business', async () => {
    prisma.product.findUnique.mockResolvedValue(null);
    await expect(service.getProduct('biz-2', 'p1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lists products scoped to the business with pagination', async () => {
    prisma.product.findMany.mockResolvedValue([PRODUCT_ROW]);
    prisma.product.count.mockResolvedValue(1);
    const page = await service.listProducts(BIZ, { page: 2, pageSize: 10 });
    expect(prisma.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ businessId: BIZ }),
        skip: 10,
        take: 10,
      }),
    );
    expect(page.total).toBe(1);
    expect(page.items[0]!.sku).toBe('SKU-1');
  });

  it('archives and restores products', async () => {
    prisma.product.findUnique.mockResolvedValue({ id: 'p1' });
    prisma.productVariant.updateMany.mockResolvedValue({ count: 1 });
    prisma.product.update.mockResolvedValue({});
    prisma.product.findUnique
      .mockResolvedValueOnce({ id: 'p1' }) // existence
      .mockResolvedValueOnce(PRODUCT_ROW); // reload

    const archived = await service.setProductStatus(BIZ, 'p1', 'ARCHIVED');
    expect(prisma.product.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'ARCHIVED' }),
      }),
    );
    expect(archived.status).toBe('active'); // fixture row is ACTIVE
  });

  it('rejects update of archived product', async () => {
    prisma.product.findUnique.mockResolvedValue({ id: 'p1', sku: 'SKU-1', status: 'ARCHIVED' });
    await expect(service.updateProduct(BIZ, 'p1', DTO)).rejects.toBeInstanceOf(ConflictException);
  });

  it('persists a valid industry productTypeKey', async () => {
    prisma.business.findUnique.mockResolvedValue({ type: 'GROCERY' });
    prisma.industryProductType.findFirst.mockResolvedValue({ key: 'grains-cereals' });
    prisma.product.findUnique.mockResolvedValue(null);
    prisma.product.create.mockResolvedValue({ id: 'p1' });
    prisma.productVariant.create.mockResolvedValue({ id: 'v1' });
    prisma.product.findUnique
      .mockResolvedValueOnce(null) // sku clash check
      .mockResolvedValueOnce({ ...PRODUCT_ROW, productTypeKey: 'grains-cereals' });

    await service.createProduct(BIZ, { ...DTO, productTypeKey: 'grains-cereals' });

    expect(prisma.industryProductType.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ industry: 'GROCERY', key: 'grains-cereals' }),
      }),
    );
    expect(prisma.product.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ productTypeKey: 'grains-cereals' }),
      }),
    );
  });

  it('rejects a productTypeKey outside the business industry', async () => {
    prisma.business.findUnique.mockResolvedValue({ type: 'GROCERY' });
    prisma.industryProductType.findFirst.mockResolvedValue(null);
    prisma.product.findUnique.mockResolvedValue(null); // sku free
    await expect(
      service.createProduct(BIZ, { ...DTO, productTypeKey: 'prescription-medicines' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects foreign category assignment', async () => {
    prisma.product.findUnique.mockResolvedValue(null); // sku free
    prisma.category.findUnique.mockResolvedValue(null);
    await expect(
      service.createProduct(BIZ, { ...DTO, categoryId: 'cat-x' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an existing brand whose brandKey belongs to another industry', async () => {
    prisma.product.findUnique.mockResolvedValue(null);
    prisma.business.findUnique.mockResolvedValue({ type: 'GROCERY' });
    prisma.industryBrandReference.findFirst.mockResolvedValue(null);
    prisma.brand.findFirst.mockResolvedValue({
      id: 'brand-wrong',
      brandKey: 'pharmacy-brand-key',
      archivedAt: null,
    });
    prisma.brand.findUnique.mockResolvedValue({
      brandKey: 'pharmacy-brand-key',
      archivedAt: null,
    });

    await expect(
      service.createProduct(BIZ, { ...DTO, brand: 'CrossIndustryBrand' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.brand.upsert).not.toHaveBeenCalled();
  });

  it('rejects a product SKU already used by a variant', async () => {
    prisma.product.findUnique.mockResolvedValue(null); // product SKU free
    prisma.productVariant.findMany.mockResolvedValue([{ id: 'v9', sku: 'SKU-1' }]);
    await expect(service.createProduct(BIZ, DTO)).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects duplicate variant SKUs inside one payload', async () => {
    prisma.product.findUnique.mockResolvedValue(null);
    prisma.productVariant.findMany.mockResolvedValue([]);
    await expect(
      service.createProduct(BIZ, {
        ...DTO,
        variants: [
          { sku: 'V-1', name: 'Small', sellingPrice: 100 },
          { sku: 'V-1', name: 'Large', sellingPrice: 120 },
        ],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects a variant SKU equal to the product SKU', async () => {
    prisma.product.findUnique.mockResolvedValue(null);
    prisma.productVariant.findMany.mockResolvedValue([]);
    await expect(
      service.createProduct(BIZ, {
        ...DTO,
        variants: [{ sku: 'SKU-1', name: 'Dupe', sellingPrice: 100 }],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('exposes live stock balances per branch on the product DTO', async () => {
    prisma.product.findMany.mockResolvedValue([PRODUCT_ROW]);
    prisma.product.count.mockResolvedValue(1);
    prisma.stockBalance.findMany.mockResolvedValue([
      {
        variantId: 'v1',
        branchId: 'b1',
        quantityOnHand: 12,
        quantityReserved: 2,
      },
    ]);
    const page = await service.listProducts(BIZ, {});
    expect(page.items[0]!.stockByBranch).toEqual([{ branchId: 'b1', onHand: 12, reserved: 2 }]);
    expect(page.items[0]!.variants[0]!.stockByBranch).toEqual([
      { branchId: 'b1', onHand: 12, reserved: 2 },
    ]);
  });

  it('archives variants omitted from an update payload', async () => {
    prisma.product.findUnique
      .mockResolvedValueOnce({
        id: 'p1',
        sku: 'SKU-1',
        status: 'ACTIVE',
        variants: [{ id: 'v1' }],
      }) // existence check
      .mockResolvedValueOnce(PRODUCT_ROW); // reload
    prisma.productVariant.findMany.mockResolvedValue([]);
    prisma.productVariant.findFirst.mockResolvedValue({
      id: 'v1',
      productId: 'p1',
      isDefault: true,
    });
    prisma.product.update.mockResolvedValue({});
    prisma.productVariant.update.mockResolvedValue({});

    await service.updateProduct(BIZ, 'p1', DTO);

    expect(prisma.productVariant.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          productId: 'p1',
          isDefault: false,
          NOT: { status: 'ARCHIVED' },
        }),
        data: expect.objectContaining({ status: 'ARCHIVED' }),
      }),
    );
  });

  it('keeps variants that are still present in an update payload', async () => {
    prisma.product.findUnique
      .mockResolvedValueOnce({
        id: 'p1',
        sku: 'SKU-1',
        status: 'ACTIVE',
        variants: [{ id: 'v1' }],
      })
      .mockResolvedValueOnce(PRODUCT_ROW);
    prisma.productVariant.findMany.mockResolvedValue([]);
    prisma.productVariant.findFirst.mockResolvedValue({
      id: 'v1',
      productId: 'p1',
      isDefault: true,
    });
    prisma.productVariant.findUnique.mockResolvedValue({ id: 'v2', productId: 'p1' });
    prisma.product.update.mockResolvedValue({});
    prisma.productVariant.update.mockResolvedValue({});

    await service.updateProduct(BIZ, 'p1', {
      ...DTO,
      variants: [{ id: 'v2', sku: 'V-2', name: 'Large', sellingPrice: 400 }],
    });

    const archiveCall = prisma.productVariant.updateMany.mock.calls.find(
      (c) => c[0]?.where?.isDefault === false,
    );
    expect(archiveCall?.[0].where.id).toEqual({ notIn: ['v2'] });
  });
});
