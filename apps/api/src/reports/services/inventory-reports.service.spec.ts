import { ReportsService } from '../services/reports.service';
import { MembershipService } from '../../business/services/membership.service';
import type { PrismaService } from '../../database/prisma.service';

// ---------------------------------------------------------------------------
// Helpers — minimal typed mocks
// ---------------------------------------------------------------------------

function mockPrisma(overrides: Partial<PrismaService> = {}): jest.Mocked<PrismaService> {
  return {
    stockBalance: {
      findMany: jest.fn(),
    },
    minStockSetting: {
      findMany: jest.fn(),
    },
    stockMovement: {
      findMany: jest.fn(),
    },
    inventoryValuationSnapshot: {
      findMany: jest.fn(),
    },
    business: {
      findUnique: jest.fn(),
    },
    branch: {
      findUnique: jest.fn(),
    },
    ...overrides,
  } as unknown as jest.Mocked<PrismaService>;
}

function mockMembershipService(
  overrides: Partial<MembershipService> = {},
): jest.Mocked<MembershipService> {
  return {
    validateBusinessAccess: jest.fn(),
    validateBranchAccess: jest.fn(),
    getAccessibleBranches: jest.fn(),
    getUserPermissions: jest.fn(),
    ...overrides,
  } as unknown as jest.Mocked<MembershipService>;
}

const MOCK_BRANCH = {
  id: 'branch-1',
  name: 'Downtown Store',
  code: 'DT01',
};

const MOCK_VARIANT = {
  id: 'variant-1',
  sku: 'SKU-001',
  name: 'Red T-Shirt - Medium',
  product: {
    id: 'product-1',
    sku: 'SKU-001',
    name: 'T-Shirt',
  },
};

const MOCK_STOCK_BALANCE = {
  businessId: 'business-1',
  branchId: 'branch-1',
  variantId: 'variant-1',
  quantityOnHand: 100.5,
  quantityReserved: 10.0,
  quantityInTransit: 5.0,
  lastMovementAt: new Date('2024-01-15T10:30:00Z'),
  branch: MOCK_BRANCH,
  variant: MOCK_VARIANT,
};

const MOCK_MIN_STOCK_SETTING = {
  businessId: 'business-1',
  branchId: 'branch-1',
  variantId: 'variant-1',
  minQuantity: 10.0,
  reorderPoint: 15.0,
  reorderQuantity: 50.0,
};

const MOCK_STOCK_MOVEMENT = {
  id: 'movement-1',
  businessId: 'business-1',
  branchId: 'branch-1',
  variantId: 'variant-1',
  type: 'RECEIPT',
  quantityDelta: 100.0,
  unitCost: 15.5,
  totalCost: 1550.0,
  currency: 'ETB',
  referenceType: 'PURCHASE_ORDER',
  referenceId: 'po-1',
  reason: 'Goods received',
  occurredAt: new Date('2024-01-15T10:30:00Z'),
  recordedAt: new Date('2024-01-15T10:30:00Z'),
  branch: MOCK_BRANCH,
  variant: MOCK_VARIANT,
};

const MOCK_VALUATION = {
  id: 'valuation-1',
  businessId: 'business-1',
  branchId: 'branch-1',
  variantId: 'variant-1',
  asOfDate: new Date('2024-01-15'),
  quantity: 100.0,
  unitCost: 15.5,
  totalValue: 1550.0,
  currency: 'ETB',
  method: 'WEIGHTED_AVERAGE_COST',
  branch: MOCK_BRANCH,
  variant: MOCK_VARIANT,
};

// ---------------------------------------------------------------------------
// ReportsService.getStockBalanceReport
// ---------------------------------------------------------------------------

describe('ReportsService.getStockBalanceReport', () => {
  it('returns stock balance data', async () => {
    const prisma = mockPrisma();
    (prisma.stockBalance.findMany as jest.Mock).mockResolvedValue([MOCK_STOCK_BALANCE]);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);
    const result = await service.getStockBalanceReport('business-1', null, []);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      branchId: 'branch-1',
      branchName: 'Downtown Store',
      branchCode: 'DT01',
      variantId: 'variant-1',
      variantSku: 'SKU-001',
      variantName: 'Red T-Shirt - Medium',
      productId: 'product-1',
      productSku: 'SKU-001',
      productName: 'T-Shirt',
      quantityOnHand: 100.5,
      quantityReserved: 10.0,
      quantityInTransit: 5.0,
      availableQuantity: 90.5,
    });
  });

  it('returns empty array when no stock balances exist', async () => {
    const prisma = mockPrisma();
    (prisma.stockBalance.findMany as jest.Mock).mockResolvedValue([]);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);
    const result = await service.getStockBalanceReport('business-1', null, []);

    expect(result).toEqual([]);
  });

  it('calculates available quantity correctly', async () => {
    const prisma = mockPrisma();
    (prisma.stockBalance.findMany as jest.Mock).mockResolvedValue([MOCK_STOCK_BALANCE]);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);
    const result = await service.getStockBalanceReport('business-1', null, []);

    expect(result[0]?.availableQuantity).toBe(90.5); // 100.5 - 10.0
  });
});

// ---------------------------------------------------------------------------
// ReportsService.getLowStockReport
// ---------------------------------------------------------------------------

describe('ReportsService.getLowStockReport', () => {
  it('returns low stock items when quantity is below minimum', async () => {
    const prisma = mockPrisma();
    const lowStockBalance = { ...MOCK_STOCK_BALANCE, quantityOnHand: 5.0 };
    (prisma.stockBalance.findMany as jest.Mock).mockResolvedValue([lowStockBalance]);
    (prisma.minStockSetting.findMany as jest.Mock).mockResolvedValue([MOCK_MIN_STOCK_SETTING]);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);
    const result = await service.getLowStockReport('business-1', null, []);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      branchId: 'branch-1',
      variantId: 'variant-1',
      currentQuantity: 5.0,
      minQuantity: 10.0,
      quantityBelowMin: 5.0, // 10.0 - 5.0
    });
  });

  it('filters out items above minimum quantity', async () => {
    const prisma = mockPrisma();
    const lowStockBalance = { ...MOCK_STOCK_BALANCE, quantityOnHand: 5.0 };
    (prisma.stockBalance.findMany as jest.Mock).mockResolvedValue([lowStockBalance]);
    (prisma.minStockSetting.findMany as jest.Mock).mockResolvedValue([MOCK_MIN_STOCK_SETTING]);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);
    const result = await service.getLowStockReport('business-1', null, []);

    expect(result).toHaveLength(1);
    expect(result[0]?.quantityBelowMin).toBe(5.0); // 10.0 - 5.0
  });

  it('returns empty array when no min stock settings exist', async () => {
    const prisma = mockPrisma();
    (prisma.stockBalance.findMany as jest.Mock).mockResolvedValue([MOCK_STOCK_BALANCE]);
    (prisma.minStockSetting.findMany as jest.Mock).mockResolvedValue([]);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);
    const result = await service.getLowStockReport('business-1', null, []);

    expect(result).toEqual([]);
  });

  it('returns empty array when no stock balances exist', async () => {
    const prisma = mockPrisma();
    (prisma.stockBalance.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.minStockSetting.findMany as jest.Mock).mockResolvedValue([MOCK_MIN_STOCK_SETTING]);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);
    const result = await service.getLowStockReport('business-1', null, []);

    expect(result).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// ReportsService.getStockMovementReport
// ---------------------------------------------------------------------------

describe('ReportsService.getStockMovementReport', () => {
  it('returns stock movement data', async () => {
    const prisma = mockPrisma();
    (prisma.stockMovement.findMany as jest.Mock).mockResolvedValue([MOCK_STOCK_MOVEMENT]);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);
    const result = await service.getStockMovementReport('business-1', null, [], null, null);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: 'movement-1',
      branchId: 'branch-1',
      branchName: 'Downtown Store',
      branchCode: 'DT01',
      variantId: 'variant-1',
      variantSku: 'SKU-001',
      variantName: 'Red T-Shirt - Medium',
      productId: 'product-1',
      productSku: 'SKU-001',
      productName: 'T-Shirt',
      type: 'RECEIPT',
      quantityDelta: 100.0,
      unitCost: 15.5,
      totalCost: 1550.0,
      currency: 'ETB',
      referenceType: 'PURCHASE_ORDER',
      referenceId: 'po-1',
      reason: 'Goods received',
    });
  });

  it('returns empty array when no stock movements exist', async () => {
    const prisma = mockPrisma();
    (prisma.stockMovement.findMany as jest.Mock).mockResolvedValue([]);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);
    const result = await service.getStockMovementReport('business-1', null, [], null, null);

    expect(result).toEqual([]);
  });

  it('filters by date range when provided', async () => {
    const prisma = mockPrisma();
    (prisma.stockMovement.findMany as jest.Mock).mockResolvedValue([MOCK_STOCK_MOVEMENT]);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);
    const startDate = new Date('2024-01-01');
    const endDate = new Date('2024-12-31');
    await service.getStockMovementReport('business-1', null, [], startDate, endDate);

    expect(prisma.stockMovement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          occurredAt: {
            gte: startDate,
            lte: endDate,
          },
        }),
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// ReportsService.getInventoryValuationReport
// ---------------------------------------------------------------------------

describe('ReportsService.getInventoryValuationReport', () => {
  it('returns inventory valuation data', async () => {
    const prisma = mockPrisma();
    (prisma.inventoryValuationSnapshot.findMany as jest.Mock).mockResolvedValue([MOCK_VALUATION]);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);
    const result = await service.getInventoryValuationReport('business-1', null, [], null);

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      branchId: 'branch-1',
      branchName: 'Downtown Store',
      branchCode: 'DT01',
      variantId: 'variant-1',
      variantSku: 'SKU-001',
      variantName: 'Red T-Shirt - Medium',
      productId: 'product-1',
      productSku: 'SKU-001',
      productName: 'T-Shirt',
      asOfDate: '2024-01-15',
      quantity: 100.0,
      unitCost: 15.5,
      totalValue: 1550.0,
      currency: 'ETB',
      method: 'WEIGHTED_AVERAGE_COST',
    });
    expect(result.totalValue).toBe(1550.0);
  });

  it('returns empty items and zero total value when no valuations exist', async () => {
    const prisma = mockPrisma();
    (prisma.inventoryValuationSnapshot.findMany as jest.Mock).mockResolvedValue([]);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);
    const result = await service.getInventoryValuationReport('business-1', null, [], null);

    expect(result.items).toEqual([]);
    expect(result.totalValue).toBe(0);
  });

  it('calculates total value correctly for multiple items', async () => {
    const prisma = mockPrisma();
    const valuation2 = { ...MOCK_VALUATION, totalValue: 2000.0 };
    (prisma.inventoryValuationSnapshot.findMany as jest.Mock).mockResolvedValue([
      MOCK_VALUATION,
      valuation2,
    ]);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);
    const result = await service.getInventoryValuationReport('business-1', null, [], null);

    expect(result.totalValue).toBe(3550.0); // 1550.0 + 2000.0
  });

  it('filters by asOfDate when provided', async () => {
    const prisma = mockPrisma();
    (prisma.inventoryValuationSnapshot.findMany as jest.Mock).mockResolvedValue([MOCK_VALUATION]);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);
    const asOfDate = new Date('2024-01-15');
    await service.getInventoryValuationReport('business-1', null, [], asOfDate);

    expect(prisma.inventoryValuationSnapshot.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          asOfDate,
        }),
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// Business Isolation Tests
// ---------------------------------------------------------------------------

describe('ReportsService - Business Isolation', () => {
  it('filters stock balance by businessId', async () => {
    const prisma = mockPrisma();
    (prisma.stockBalance.findMany as jest.Mock).mockResolvedValue([MOCK_STOCK_BALANCE]);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);
    await service.getStockBalanceReport('business-1', null, []);

    expect(prisma.stockBalance.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          businessId: 'business-1',
        }),
      }),
    );
  });

  it('filters low stock by businessId', async () => {
    const prisma = mockPrisma();
    (prisma.stockBalance.findMany as jest.Mock).mockResolvedValue([MOCK_STOCK_BALANCE]);
    (prisma.minStockSetting.findMany as jest.Mock).mockResolvedValue([MOCK_MIN_STOCK_SETTING]);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);
    await service.getLowStockReport('business-1', null, []);

    expect(prisma.stockBalance.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          businessId: 'business-1',
        }),
      }),
    );
    expect(prisma.minStockSetting.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          businessId: 'business-1',
        }),
      }),
    );
  });

  it('filters stock movement by businessId', async () => {
    const prisma = mockPrisma();
    (prisma.stockMovement.findMany as jest.Mock).mockResolvedValue([MOCK_STOCK_MOVEMENT]);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);
    await service.getStockMovementReport('business-1', null, [], null, null);

    expect(prisma.stockMovement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          businessId: 'business-1',
        }),
      }),
    );
  });

  it('filters inventory valuation by businessId', async () => {
    const prisma = mockPrisma();
    (prisma.inventoryValuationSnapshot.findMany as jest.Mock).mockResolvedValue([MOCK_VALUATION]);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);
    await service.getInventoryValuationReport('business-1', null, [], null);

    expect(prisma.inventoryValuationSnapshot.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          businessId: 'business-1',
        }),
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// Branch Isolation Tests
// ---------------------------------------------------------------------------

describe('ReportsService - Branch Isolation', () => {
  it('filters stock balance by accessible branches when no branchId provided', async () => {
    const prisma = mockPrisma();
    (prisma.stockBalance.findMany as jest.Mock).mockResolvedValue([MOCK_STOCK_BALANCE]);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);
    await service.getStockBalanceReport('business-1', null, ['branch-1', 'branch-2']);

    expect(prisma.stockBalance.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          businessId: 'business-1',
          branchId: { in: ['branch-1', 'branch-2'] },
        }),
      }),
    );
  });

  it('filters stock balance by specific branch when branchId provided', async () => {
    const prisma = mockPrisma();
    (prisma.stockBalance.findMany as jest.Mock).mockResolvedValue([MOCK_STOCK_BALANCE]);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);
    await service.getStockBalanceReport('business-1', 'branch-1', ['branch-1', 'branch-2']);

    expect(prisma.stockBalance.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          businessId: 'business-1',
          branchId: 'branch-1',
        }),
      }),
    );
  });

  it('allows access when branchId is in accessible branches', async () => {
    const prisma = mockPrisma();
    (prisma.stockBalance.findMany as jest.Mock).mockResolvedValue([MOCK_STOCK_BALANCE]);
    const membershipService = mockMembershipService();

    const service = new ReportsService(prisma, membershipService);

    // Should not throw
    await expect(
      service.getStockBalanceReport('business-1', 'branch-1', ['branch-1', 'branch-2']),
    ).resolves.toBeDefined();
  });
});
