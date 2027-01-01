import { Prisma } from '@prisma/client';
import { FinanceService, type FinanceScope } from './finance.service';
import type { PrismaService } from '../../database/prisma.service';
import type { MembershipService } from '../../business/services/membership.service';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const D = (v: number | string) => new Prisma.Decimal(v);

function mockPrisma(overrides: Record<string, unknown> = {}) {
  const base = {
    sale: { findMany: jest.fn().mockResolvedValue([]) },
    saleLine: { findMany: jest.fn().mockResolvedValue([]) },
    returnLine: { findMany: jest.fn().mockResolvedValue([]) },
    refund: { findMany: jest.fn().mockResolvedValue([]) },
    expense: { findMany: jest.fn().mockResolvedValue([]) },
    salaryRecord: { findMany: jest.fn().mockResolvedValue([]) },
    purchaseOrder: { findMany: jest.fn().mockResolvedValue([]) },
    supplierPayment: { findMany: jest.fn().mockResolvedValue([]) },
    stockBalance: { findMany: jest.fn().mockResolvedValue([]) },
    branch: { findMany: jest.fn().mockResolvedValue([]) },
  };
  return { ...base, ...overrides };
}

function makeScope(overrides: Partial<FinanceScope> = {}): FinanceScope {
  return {
    businessId: 'biz-1',
    branchId: null,
    businessWide: true,
    restrictedBranchIds: null,
    noAccess: false,
    from: null,
    to: null,
    ...overrides,
  };
}

function service(prisma: ReturnType<typeof mockPrisma>) {
  const membership = {} as MembershipService;
  return new FinanceService(prisma as unknown as PrismaService, membership);
}

// ---------------------------------------------------------------------------
// loadFinancials / getOverview — revenue, COGS, profit, OpEx, outstanding
// ---------------------------------------------------------------------------

describe('FinanceService.getOverview', () => {
  it('computes revenue, WAC COGS, gross profit, OpEx and net profit', async () => {
    const prisma = mockPrisma();
    prisma.sale.findMany.mockResolvedValue([{ id: 's1', branchId: 'b1', total: D(1000) }] as never);
    prisma.saleLine.findMany.mockResolvedValue([
      { id: 'l1', saleId: 's1', variantId: 'v1', quantity: D(10), unitCostSnapshot: D(50) },
    ] as never);
    prisma.returnLine.findMany.mockResolvedValue([
      { saleLineId: 'l1', quantityApproved: D(2), quantityRequested: D(2) },
    ] as never);
    prisma.refund.findMany.mockResolvedValue([{ amount: D(100) }] as never);
    prisma.expense.findMany.mockResolvedValue([
      { amount: D(200), category: 'RENT', branchId: 'b1' },
    ] as never);
    prisma.salaryRecord.findMany.mockResolvedValue([
      {
        employeeId: 'e1',
        periodType: 'MONTHLY',
        periodKey: '2026-12',
        amountDue: D(300),
        amountPaid: D(100),
        employee: { fullName: 'A', employeeCode: 'E1' },
      },
    ] as never);
    prisma.purchaseOrder.findMany.mockResolvedValue([
      {
        id: 'po1',
        branchId: 'b1',
        total: D(1000),
        supplierId: 'sup1',
        number: 'PO-1',
        status: 'RECEIVED',
        supplier: { name: 'Supplier' },
        branch: { name: 'Branch' },
        createdAt: new Date('2026-12-01'),
      },
    ] as never);
    prisma.supplierPayment.findMany.mockResolvedValue([
      { purchaseOrderId: 'po1', amount: D(400) },
    ] as never);

    const out = await service(prisma).getOverview(makeScope());

    // revenue = 1000 − 100 refund = 900
    expect(out.totalRevenue).toBe(900);
    // COGS = (10 − 2 returned) × 50 snapshot = 400
    expect(out.cogs).toBe(400);
    // gross = 900 − 400 = 500; OpEx = 200 expense + 300 salary due = 500
    expect(out.grossProfit).toBe(500);
    expect(out.operatingExpenses).toBe(500);
    expect(out.netOperatingProfit).toBe(0);
    // salary: due 300 counted ONCE; paid 100 → outstanding 200
    expect(out.salaryExpense).toBe(300);
    expect(out.outstandingSalaries).toBe(200);
    // supplier: 1000 − 400 paid = 600 outstanding, NOT in OpEx
    expect(out.outstandingSupplierPayments).toBe(600);
  });

  it('falls back to current WAC when unitCostSnapshot is missing', async () => {
    const prisma = mockPrisma();
    prisma.sale.findMany.mockResolvedValue([{ id: 's1', branchId: 'b1', total: D(200) }] as never);
    prisma.saleLine.findMany.mockResolvedValue([
      { id: 'l1', saleId: 's1', variantId: 'v1', quantity: D(4), unitCostSnapshot: null },
    ] as never);
    prisma.stockBalance.findMany.mockResolvedValue([
      { branchId: 'b1', variantId: 'v1', averageUnitCost: D(30) },
    ] as never);

    const out = await service(prisma).getOverview(makeScope());
    expect(out.cogs).toBe(120);
    expect(out.grossProfit).toBe(80);
  });

  it('counts a salary period once regardless of payment count', async () => {
    const prisma = mockPrisma();
    // Two payments against the same SalaryRecord must not double-count.
    prisma.salaryRecord.findMany.mockResolvedValue([
      {
        employeeId: 'e1',
        periodType: 'MONTHLY',
        periodKey: '2026-12',
        amountDue: D(1000),
        amountPaid: D(400),
        employee: { fullName: 'A', employeeCode: 'E1' },
      },
    ] as never);

    const f = await service(prisma).loadFinancials(makeScope());
    expect(f.salaryExpense.toNumber()).toBe(1000);
    expect(f.outstandingSalaries.toNumber()).toBe(600);
  });

  it('returns zeros for a restricted user with no accessible branches', async () => {
    const prisma = mockPrisma();
    const out = await service(prisma).getOverview(
      makeScope({ businessWide: false, restrictedBranchIds: [], noAccess: true }),
    );
    expect(out.totalRevenue).toBe(0);
    expect(out.netOperatingProfit).toBe(0);
    expect(prisma.sale.findMany).not.toHaveBeenCalled();
  });

  it('clamps branch-restricted users to their assigned branches', async () => {
    const prisma = mockPrisma();
    prisma.sale.findMany.mockResolvedValue([{ id: 's1', branchId: 'b1', total: D(500) }] as never);
    await service(prisma).loadFinancials(
      makeScope({ businessWide: false, restrictedBranchIds: ['b1'] }),
    );
    const where = prisma.sale.findMany.mock.calls[0][0].where as { branchId?: unknown };
    expect(where.branchId).toEqual({ in: ['b1'] });
  });
});

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

describe('FinanceService reports', () => {
  it('expense breakdown groups by category', async () => {
    const prisma = mockPrisma();
    prisma.expense.findMany.mockResolvedValue([
      { amount: D(100), category: 'RENT', branchId: 'b1' },
      { amount: D(50), category: 'RENT', branchId: 'b1' },
      { amount: D(30), category: 'INTERNET', branchId: 'b1' },
    ] as never);
    const out = await service(prisma).getExpenseBreakdown(makeScope());
    expect(out.total).toBe(180);
    expect(out.items[0]).toEqual({ category: 'RENT', total: 150, count: 2 });
  });

  it('supplier balances report per-PO and per-supplier outstanding', async () => {
    const prisma = mockPrisma();
    prisma.purchaseOrder.findMany
      .mockResolvedValueOnce([
        {
          id: 'po1',
          branchId: 'b1',
          total: D(1000),
          supplierId: 'sup1',
          number: 'PO-1',
          status: 'RECEIVED',
          supplier: { name: 'S' },
          branch: { name: 'B' },
          createdAt: new Date('2026-12-01'),
        },
      ] as never)
      .mockResolvedValueOnce([
        {
          id: 'po1',
          number: 'PO-1',
          total: D(1000),
          status: 'RECEIVED',
          supplierId: 'sup1',
          branchId: 'b1',
          supplier: { name: 'Supplier One', code: 'SUP1' },
          branch: { name: 'Branch One' },
          createdAt: new Date('2026-12-01'),
          supplierPayments: [
            { number: 'SP-1', amount: D(400), paidAt: new Date('2026-12-01'), method: 'CASH' },
          ],
        },
      ] as never);
    prisma.supplierPayment.findMany.mockResolvedValue([
      { purchaseOrderId: 'po1', amount: D(400) },
    ] as never);

    const out = await service(prisma).getSupplierBalances(makeScope());
    expect(out.items[0]!.balance).toBe(600);
    expect(out.items[0]!.paymentStatus).toBe('PARTIAL');
    expect(out.suppliers[0]!.outstanding).toBe(600);
    expect(out.totalOutstanding).toBe(600);
  });
});
