import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { MembershipService } from '../../business/services/membership.service';
import { hasPermission } from '../../business/permission-policy';

const dec = (v: Prisma.Decimal | number | string | null | undefined) =>
  v === null || v === undefined ? new Prisma.Decimal(0) : new Prisma.Decimal(v);

export interface FinanceScope {
  businessId: string;
  /** null = all accessible branches */
  branchId: string | null;
  /**
   * True when the user holds business-wide report permission (reports.view —
   * OWNER). Restricted users only see their assigned branches and never
   * business-wide (null-branch) expenses.
   */
  businessWide: boolean;
  /** Assigned branch ids for restricted users; null for business-wide users. */
  restrictedBranchIds: string[] | null;
  /** True when a restricted user has zero accessible branches. */
  noAccess: boolean;
  from: Date | null;
  to: Date | null;
}

interface LoadedFinancials {
  revenue: Prisma.Decimal;
  refunds: Prisma.Decimal;
  cogs: Prisma.Decimal;
  expenses: Prisma.Decimal;
  salaryExpense: Prisma.Decimal;
  outstandingSalaries: Prisma.Decimal;
  outstandingSuppliers: Prisma.Decimal;
  /** Per-branch aggregates for branch-level reporting. */
  byBranch: Map<
    string,
    { revenue: Prisma.Decimal; cogs: Prisma.Decimal; expenses: Prisma.Decimal }
  >;
  expenseByCategory: Map<string, { total: Prisma.Decimal; count: number }>;
}

/**
 * Financial aggregation service — the single place dashboard and reports get
 * money figures, so both always agree.
 *
 * Definitions (deliberately simple, beginner-friendly):
 *  - Net revenue   = completed sale totals − completed refund amounts.
 *  - COGS          = Σ sold qty × unit cost snapshot (WAC at sale time),
 *                    minus returned qty × same cost. Lines without a
 *                    snapshot fall back to the variant's current average
 *                    unit cost on that branch.
 *  - Gross profit  = net revenue − COGS.
 *  - OpEx          = active Expense rows + salary obligations whose period
 *                    falls inside the range (each SalaryRecord counts ONCE
 *                    per period — partial payments never duplicate it).
 *  - Net profit    = gross profit − OpEx.
 *  - Outstanding suppliers = per non-cancelled PO: max(0, total − PAID
 *    supplier payments). Supplier payments never enter OpEx — they settle
 *    inventory liabilities, not operating spend.
 */
@Injectable()
export class FinanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly membershipService: MembershipService,
  ) {}

  /**
   * Resolves access and builds the branch/date scope. Callers must already
   * have passed the permission guard; this enforces tenant + branch
   * isolation server-side.
   */
  async resolveScope(
    userId: string,
    businessId: string,
    opts: { branchId?: string | null; from?: string | null; to?: string | null },
  ): Promise<FinanceScope> {
    const membership = await this.membershipService.validateBusinessAccess(userId, businessId);
    const accessibleBranchIds = (
      await this.membershipService.getAccessibleBranches(userId, businessId)
    ).map((b) => b.id);
    const permissions = await this.membershipService.getUserPermissions(userId, businessId);
    const businessWide = membership.isOwner || hasPermission(permissions, 'reports.view');

    const branchId = opts.branchId ?? null;
    if (branchId && !accessibleBranchIds.includes(branchId)) {
      const exists = await this.prisma.branch.findFirst({
        where: { businessId, id: branchId },
        select: { id: true },
      });
      if (!exists) throw new NotFoundException('Branch not found');
    }

    const parse = (v?: string | null) => {
      if (!v) return null;
      const d = new Date(v);
      if (Number.isNaN(d.getTime())) return null;
      return d;
    };
    return {
      businessId,
      branchId,
      businessWide,
      restrictedBranchIds: businessWide ? null : accessibleBranchIds,
      noAccess: !businessWide && accessibleBranchIds.length === 0,
      from: parse(opts.from),
      to: parse(opts.to),
    };
  }

  /**
   * Loads and aggregates every figure the financial reports need.
   * Kept in one place so overview, P&L and branch reports stay consistent.
   */
  async loadFinancials(scope: FinanceScope): Promise<LoadedFinancials> {
    const { businessId } = scope;
    if (scope.noAccess) {
      return {
        revenue: new Prisma.Decimal(0),
        refunds: new Prisma.Decimal(0),
        cogs: new Prisma.Decimal(0),
        expenses: new Prisma.Decimal(0),
        salaryExpense: new Prisma.Decimal(0),
        outstandingSalaries: new Prisma.Decimal(0),
        outstandingSuppliers: new Prisma.Decimal(0),
        byBranch: new Map(),
        expenseByCategory: new Map(),
      };
    }
    // Effective branch restriction: explicit ?branchId wins; otherwise
    // restricted users clamp to their assignments; business-wide users see all.
    const effectiveBranchIds = scope.branchId ? [scope.branchId] : scope.restrictedBranchIds;
    const branchScope =
      effectiveBranchIds === null
        ? undefined
        : effectiveBranchIds.length > 0
          ? { in: effectiveBranchIds }
          : { in: [] as string[] };

    const saleWhere: Prisma.SaleWhereInput = {
      businessId,
      status: 'COMPLETED',
      ...(scope.from || scope.to
        ? {
            completedAt: {
              ...(scope.from ? { gte: scope.from } : {}),
              ...(scope.to ? { lte: scope.to } : {}),
            },
          }
        : {}),
      ...(branchScope ? { branchId: branchScope } : {}),
    };

    const [sales, expenses, salaryRecords, purchaseOrders] = await Promise.all([
      this.prisma.sale.findMany({
        where: saleWhere,
        select: { id: true, branchId: true, total: true },
      }),
      this.prisma.expense.findMany({
        where: {
          businessId,
          status: 'ACTIVE',
          // Business-wide viewers also see business-wide (null-branch)
          // expenses; branch-scoped viewers only see their branches.
          ...(branchScope
            ? scope.businessWide && !scope.branchId
              ? { OR: [{ branchId: branchScope }, { branchId: null }] }
              : { branchId: branchScope }
            : {}),
          ...(scope.from || scope.to
            ? {
                expenseDate: {
                  ...(scope.from ? { gte: scope.from } : {}),
                  ...(scope.to ? { lte: scope.to } : {}),
                },
              }
            : {}),
        },
        select: { amount: true, category: true, branchId: true },
      }),
      this.prisma.salaryRecord.findMany({
        where: { businessId },
        select: {
          id: true,
          employeeId: true,
          periodType: true,
          periodKey: true,
          amountDue: true,
          amountPaid: true,
          employee: { select: { fullName: true, employeeCode: true } },
        },
      }),
      this.prisma.purchaseOrder.findMany({
        where: {
          businessId,
          status: { notIn: ['DRAFT', 'CANCELLED'] },
          ...(branchScope ? { branchId: branchScope } : {}),
        },
        select: {
          id: true,
          branchId: true,
          total: true,
          supplierId: true,
          number: true,
          status: true,
          supplier: { select: { name: true } },
          branch: { select: { name: true } },
        },
      }),
    ]);

    const saleIds = sales.map((s) => s.id);
    const saleBranchById = new Map(sales.map((s) => [s.id, s.branchId]));

    const [saleLines, returnLinesExact, refunds, supplierPayments] = await Promise.all([
      saleIds.length
        ? this.prisma.saleLine.findMany({
            where: { businessId, saleId: { in: saleIds } },
            select: {
              id: true,
              saleId: true,
              variantId: true,
              quantity: true,
              unitCostSnapshot: true,
            },
          })
        : Promise.resolve([]),
      saleIds.length
        ? this.prisma.returnLine.findMany({
            where: {
              businessId,
              saleLine: { saleId: { in: saleIds } },
              returnRequest: { status: 'COMPLETED' },
            },
            select: {
              saleLineId: true,
              quantityApproved: true,
              quantityRequested: true,
            },
          })
        : Promise.resolve([]),
      this.prisma.refund.findMany({
        where: {
          businessId,
          status: 'COMPLETED',
          ...(branchScope ? { branchId: branchScope } : {}),
          ...(scope.from || scope.to
            ? {
                completedAt: {
                  ...(scope.from ? { gte: scope.from } : {}),
                  ...(scope.to ? { lte: scope.to } : {}),
                },
              }
            : {}),
        },
        select: { amount: true },
      }),
      purchaseOrders.length
        ? this.prisma.supplierPayment.findMany({
            where: {
              businessId,
              status: 'PAID',
              purchaseOrderId: { in: purchaseOrders.map((p) => p.id) },
            },
            select: { purchaseOrderId: true, amount: true },
          })
        : Promise.resolve([]),
    ]);

    // Fallback cost: current WAC per branch+variant for legacy lines that
    // predate unitCostSnapshot.
    const variantIds = [...new Set(saleLines.map((l) => l.variantId))];
    const branchIdsForCost = [...new Set(saleBranchById.values())];
    const balances = variantIds.length
      ? await this.prisma.stockBalance.findMany({
          where: {
            businessId,
            variantId: { in: variantIds },
            ...(branchScope ? { branchId: { in: branchIdsForCost } } : {}),
          },
          select: { branchId: true, variantId: true, averageUnitCost: true },
        })
      : [];
    const avgCost = new Map(
      balances.map((b) => [`${b.branchId}:${b.variantId}`, dec(b.averageUnitCost)]),
    );

    const returnedQtyBySaleLineId = new Map<string, Prisma.Decimal>();
    for (const rl of returnLinesExact) {
      const qty = rl.quantityApproved ?? rl.quantityRequested;
      returnedQtyBySaleLineId.set(
        rl.saleLineId,
        (returnedQtyBySaleLineId.get(rl.saleLineId) ?? new Prisma.Decimal(0)).plus(qty),
      );
    }

    let revenue = new Prisma.Decimal(0);
    let cogs = new Prisma.Decimal(0);
    const byBranch = new Map<
      string,
      { revenue: Prisma.Decimal; cogs: Prisma.Decimal; expenses: Prisma.Decimal }
    >();
    const branchBucket = (id: string) => {
      let b = byBranch.get(id);
      if (!b) {
        b = {
          revenue: new Prisma.Decimal(0),
          cogs: new Prisma.Decimal(0),
          expenses: new Prisma.Decimal(0),
        };
        byBranch.set(id, b);
      }
      return b;
    };

    for (const s of sales) revenue = revenue.plus(s.total);
    for (const r of refunds) revenue = revenue.minus(r.amount);

    for (const l of saleLines) {
      const branchId = saleBranchById.get(l.saleId);
      if (!branchId) continue;
      const returned = returnedQtyBySaleLineId.get(l.id) ?? new Prisma.Decimal(0);
      const soldQty = dec(l.quantity).minus(returned);
      if (soldQty.lte(0)) continue;
      const cost =
        l.unitCostSnapshot !== null
          ? dec(l.unitCostSnapshot)
          : (avgCost.get(`${branchId}:${l.variantId}`) ?? new Prisma.Decimal(0));
      const lineCogs = soldQty.times(cost);
      cogs = cogs.plus(lineCogs);
      const bucket = branchBucket(branchId);
      bucket.cogs = bucket.cogs.plus(lineCogs);
    }
    for (const s of sales) {
      const bucket = branchBucket(s.branchId);
      bucket.revenue = bucket.revenue.plus(s.total);
    }

    let expenseTotal = new Prisma.Decimal(0);
    const expenseByCategory = new Map<string, { total: Prisma.Decimal; count: number }>();
    for (const e of expenses) {
      expenseTotal = expenseTotal.plus(e.amount);
      const cat = expenseByCategory.get(e.category) ?? { total: new Prisma.Decimal(0), count: 0 };
      cat.total = cat.total.plus(e.amount);
      cat.count += 1;
      expenseByCategory.set(e.category, cat);
      if (e.branchId) {
        branchBucket(e.branchId).expenses = branchBucket(e.branchId).expenses.plus(e.amount);
      }
    }
    // Note: branch-level revenue is gross of refunds (refunds carry a
    // branchId but are netted only at business level) — documented
    // limitation; business-level figures are always exact.

    // Salary: obligation counts once per period; outstanding is current.
    const fromKey = scope.from ? scope.from.toISOString().slice(0, 10) : null;
    const toKey = scope.to ? scope.to.toISOString().slice(0, 10) : null;
    const fromMonth = scope.from ? scope.from.toISOString().slice(0, 7) : null;
    const toMonth = scope.to ? scope.to.toISOString().slice(0, 7) : null;
    let salaryExpense = new Prisma.Decimal(0);
    let outstandingSalaries = new Prisma.Decimal(0);
    for (const r of salaryRecords) {
      const remaining = dec(r.amountDue).minus(dec(r.amountPaid));
      if (remaining.gt(0)) outstandingSalaries = outstandingSalaries.plus(remaining);
      const inRange =
        (!fromKey && !toKey) ||
        (r.periodType === 'MONTHLY'
          ? (!fromMonth || r.periodKey >= fromMonth) && (!toMonth || r.periodKey <= toMonth)
          : (!fromKey || r.periodKey >= fromKey) && (!toKey || r.periodKey <= toKey));
      if (inRange) salaryExpense = salaryExpense.plus(r.amountDue);
    }

    const paidByPo = new Map<string, Prisma.Decimal>();
    for (const p of supplierPayments) {
      if (!p.purchaseOrderId) continue;
      paidByPo.set(
        p.purchaseOrderId,
        (paidByPo.get(p.purchaseOrderId) ?? new Prisma.Decimal(0)).plus(p.amount),
      );
    }
    let outstandingSuppliers = new Prisma.Decimal(0);
    for (const po of purchaseOrders) {
      const balance = dec(po.total).minus(paidByPo.get(po.id) ?? new Prisma.Decimal(0));
      if (balance.gt(0)) outstandingSuppliers = outstandingSuppliers.plus(balance);
    }

    return {
      revenue,
      refunds: refunds.reduce((a, r) => a.plus(r.amount), new Prisma.Decimal(0)),
      cogs,
      expenses: expenseTotal,
      salaryExpense,
      outstandingSalaries,
      outstandingSuppliers,
      byBranch,
      expenseByCategory,
    };
  }

  private money(v: Prisma.Decimal): number {
    return Number(v.toFixed(2));
  }

  async getOverview(scope: FinanceScope) {
    const f = await this.loadFinancials(scope);
    const grossProfit = f.revenue.minus(f.cogs);
    const operatingExpenses = f.expenses.plus(f.salaryExpense);
    const netOperatingProfit = grossProfit.minus(operatingExpenses);
    return {
      totalRevenue: this.money(f.revenue),
      refunds: this.money(f.refunds),
      cogs: this.money(f.cogs),
      grossProfit: this.money(grossProfit),
      operatingExpenses: this.money(operatingExpenses),
      expenses: this.money(f.expenses),
      salaryExpense: this.money(f.salaryExpense),
      netOperatingProfit: this.money(netOperatingProfit),
      outstandingSupplierPayments: this.money(f.outstandingSuppliers),
      outstandingSalaries: this.money(f.outstandingSalaries),
    };
  }

  async getProfitLoss(scope: FinanceScope) {
    const f = await this.loadFinancials(scope);
    const grossProfit = f.revenue.minus(f.cogs);
    const operatingExpenses = f.expenses.plus(f.salaryExpense);
    return {
      revenue: this.money(f.revenue),
      refunds: this.money(f.refunds),
      cogs: this.money(f.cogs),
      grossProfit: this.money(grossProfit),
      operatingExpenses: this.money(operatingExpenses),
      expenses: this.money(f.expenses),
      salaryExpense: this.money(f.salaryExpense),
      netOperatingProfit: this.money(grossProfit.minus(operatingExpenses)),
      outstandingSupplierPayments: this.money(f.outstandingSuppliers),
      outstandingSalaries: this.money(f.outstandingSalaries),
    };
  }

  async getExpenseBreakdown(scope: FinanceScope) {
    const f = await this.loadFinancials(scope);
    const rows = [...f.expenseByCategory.entries()].map(([category, v]) => ({
      category,
      total: this.money(v.total),
      count: v.count,
    }));
    rows.sort((a, b) => b.total - a.total);
    return { items: rows, total: this.money(f.expenses) };
  }

  async getSalaryReport(scope: FinanceScope, page = 1, pageSize = 50) {
    const records = await this.prisma.salaryRecord.findMany({
      where: { businessId: scope.businessId },
      include: {
        employee: { select: { id: true, fullName: true, employeeCode: true } },
        payments: { orderBy: { paidAt: 'asc' } },
      },
      orderBy: [{ periodKey: 'desc' }, { createdAt: 'desc' }],
    });
    const items = records.map((r) => {
      const due = dec(r.amountDue);
      const paid = dec(r.amountPaid);
      const remaining = due.minus(paid);
      return {
        id: r.id,
        employeeId: r.employee.id,
        employeeName: r.employee.fullName,
        employeeCode: r.employee.employeeCode,
        periodType: r.periodType,
        periodKey: r.periodKey,
        amountDue: this.money(due),
        amountPaid: this.money(paid),
        remaining: this.money(remaining),
        status: remaining.lte(0) ? 'PAID' : paid.gt(0) ? 'PARTIAL' : 'UNPAID',
        payments: r.payments.map((p) => ({
          id: p.id,
          amount: this.money(p.amount),
          paidAt: p.paidAt.toISOString(),
          method: p.method,
          reference: p.reference ?? undefined,
        })),
      };
    });
    const total = items.reduce((a, i) => a + i.amountDue, 0);
    const paid = items.reduce((a, i) => a + i.amountPaid, 0);
    const outstanding = items.reduce((a, i) => a + i.remaining, 0);
    const start = (page - 1) * pageSize;
    return {
      items: items.slice(start, start + pageSize),
      total: items.length,
      page,
      pageSize,
      summary: { amountDue: total, amountPaid: paid, outstanding },
    };
  }

  async getSupplierBalances(scope: FinanceScope) {
    const f = await this.loadFinancials(scope);
    void f;
    const effectiveBranchIds = scope.branchId ? [scope.branchId] : scope.restrictedBranchIds;
    const pos = await this.prisma.purchaseOrder.findMany({
      where: {
        businessId: scope.businessId,
        status: { notIn: ['DRAFT', 'CANCELLED'] },
        ...(effectiveBranchIds === null
          ? {}
          : effectiveBranchIds.length > 0
            ? { branchId: { in: effectiveBranchIds } }
            : { branchId: { in: [] as string[] } }),
      },
      select: {
        id: true,
        number: true,
        total: true,
        status: true,
        supplierId: true,
        branchId: true,
        createdAt: true,
        supplier: { select: { name: true, code: true } },
        branch: { select: { name: true } },
        supplierPayments: {
          where: { status: 'PAID' },
          select: {
            id: true,
            amount: true,
            paidAt: true,
            method: true,
            number: true,
            reference: true,
            notes: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    const items = pos.map((po) => {
      const paid = po.supplierPayments.reduce((a, p) => a.plus(p.amount), new Prisma.Decimal(0));
      const total = dec(po.total);
      const balance = total.minus(paid);
      return {
        purchaseOrderId: po.id,
        poNumber: po.number,
        supplierId: po.supplierId,
        supplierName: po.supplier.name,
        supplierCode: po.supplier.code,
        branchId: po.branchId,
        branchName: po.branch.name,
        poStatus: po.status,
        createdAt: po.createdAt.toISOString(),
        total: this.money(total),
        paid: this.money(paid),
        balance: this.money(Prisma.Decimal.max(balance, 0)),
        paymentStatus: balance.lte(0) ? 'PAID' : paid.gt(0) ? 'PARTIAL' : 'UNPAID',
        payments: po.supplierPayments.map((p) => ({
          id: p.id,
          number: p.number,
          amount: this.money(p.amount),
          paidAt: p.paidAt?.toISOString(),
          method: p.method,
          reference: p.reference ?? undefined,
          notes: p.notes ?? undefined,
        })),
      };
    });
    const bySupplier = new Map<string, { name: string; balance: number }>();
    for (const i of items) {
      const cur = bySupplier.get(i.supplierId) ?? { name: i.supplierName, balance: 0 };
      cur.balance += i.balance;
      bySupplier.set(i.supplierId, cur);
    }
    return {
      items,
      suppliers: [...bySupplier.entries()].map(([supplierId, v]) => ({
        supplierId,
        supplierName: v.name,
        outstanding: v.balance,
      })),
      totalOutstanding: items.reduce((a, i) => a + i.balance, 0),
    };
  }

  async getBranchProfitability(scope: FinanceScope) {
    const f = await this.loadFinancials(scope);
    const branchIds = [...new Set([...f.byBranch.keys()])];
    const branches = branchIds.length
      ? await this.prisma.branch.findMany({
          where: { businessId: scope.businessId, id: { in: branchIds } },
          select: { id: true, name: true, code: true },
        })
      : [];
    const nameById = new Map(branches.map((b) => [b.id, b]));

    const items = [...f.byBranch.entries()].map(([branchId, v]) => {
      const gross = v.revenue.minus(v.cogs);
      return {
        branchId,
        branchName: nameById.get(branchId)?.name ?? branchId,
        branchCode: nameById.get(branchId)?.code ?? '',
        revenue: this.money(v.revenue),
        cogs: this.money(v.cogs),
        grossProfit: this.money(gross),
        operatingExpenses: this.money(v.expenses),
        netProfit: this.money(gross.minus(v.expenses)),
      };
    });
    items.sort((a, b) => b.revenue - a.revenue);
    return { items };
  }

  /**
   * Unified chronological financial activity feed — sales income, refunds,
   * business expenses, salary payments and supplier payments drawn from the
   * SAME records the P&L uses, so the feed always reconciles with reports.
   * Read-only: it never creates transactions or a second ledger.
   *
   * Amounts are signed: money in is positive (sales), money out is negative.
   * Salary payments are business-wide records (not branch-attributed), so
   * they are only included for business-wide viewers — matching the salary
   * report's reports.view requirement.
   */
  async getFinancialActivity(
    scope: FinanceScope,
    opts: { type?: string | null; q?: string | null; page?: number; pageSize?: number } = {},
  ) {
    const effectiveBranchIds = scope.branchId ? [scope.branchId] : scope.restrictedBranchIds;
    const branchScope =
      effectiveBranchIds === null
        ? undefined
        : effectiveBranchIds.length > 0
          ? { in: effectiveBranchIds }
          : { in: [] as string[] };

    const tsRange =
      scope.from || scope.to
        ? {
            ...(scope.from ? { gte: scope.from } : {}),
            ...(scope.to ? { lte: scope.to } : {}),
          }
        : undefined;
    const dateRange = tsRange
      ? {
          ...(scope.from ? { gte: scope.from } : {}),
          ...(scope.to ? { lte: scope.to } : {}),
        }
      : undefined;

    const TAKE = 1000;
    const [sales, refunds, expenses, salaryPayments, supplierPayments, cashEntries, ledgerPayments, business] =
      await Promise.all([
        this.prisma.sale.findMany({
          where: {
            businessId: scope.businessId,
            status: 'COMPLETED',
            ...(tsRange ? { completedAt: tsRange } : {}),
            ...(branchScope ? { branchId: branchScope } : {}),
          },
          select: {
            id: true,
            receiptNumber: true,
            total: true,
            currency: true,
            completedAt: true,
            branchId: true,
            branch: { select: { name: true } },
          },
          orderBy: { completedAt: 'desc' },
          take: TAKE,
        }),
        this.prisma.refund.findMany({
          where: {
            businessId: scope.businessId,
            status: 'COMPLETED',
            ...(tsRange ? { completedAt: tsRange } : {}),
            ...(branchScope ? { branchId: branchScope } : {}),
          },
          select: {
            id: true,
            number: true,
            amount: true,
            currency: true,
            completedAt: true,
            branchId: true,
            branch: { select: { name: true } },
          },
          orderBy: { completedAt: 'desc' },
          take: TAKE,
        }),
        this.prisma.expense.findMany({
          where: {
            businessId: scope.businessId,
            status: 'ACTIVE',
            ...(branchScope
              ? scope.businessWide && !scope.branchId
                ? { OR: [{ branchId: branchScope }, { branchId: null }] }
                : { branchId: branchScope }
              : {}),
            ...(dateRange ? { expenseDate: dateRange } : {}),
          },
          select: {
            id: true,
            title: true,
            category: true,
            amount: true,
            currency: true,
            expenseDate: true,
            status: true,
            branchId: true,
            branch: { select: { name: true } },
          },
          orderBy: { expenseDate: 'desc' },
          take: TAKE,
        }),
        scope.businessWide
          ? this.prisma.salaryPayment.findMany({
              where: {
                businessId: scope.businessId,
                ...(tsRange ? { paidAt: tsRange } : {}),
              },
              select: {
                id: true,
                amount: true,
                paidAt: true,
                method: true,
                reference: true,
                salaryRecord: {
                  select: {
                    periodKey: true,
                    periodType: true,
                    employee: { select: { fullName: true } },
                  },
                },
              },
              orderBy: { paidAt: 'desc' },
              take: TAKE,
            })
          : Promise.resolve([]),
        this.prisma.supplierPayment.findMany({
          where: {
            businessId: scope.businessId,
            status: 'PAID',
            ...(tsRange
              ? {
                  OR: [
                    { paidAt: tsRange },
                    { paidAt: null, createdAt: tsRange },
                  ],
                }
              : {}),
            ...(branchScope ? { purchaseOrder: { branchId: branchScope } } : {}),
          },
          select: {
            id: true,
            number: true,
            amount: true,
            currency: true,
            method: true,
            reference: true,
            paidAt: true,
            createdAt: true,
            supplier: { select: { name: true } },
            purchaseOrder: {
              select: {
                number: true,
                branchId: true,
                branch: { select: { name: true } },
              },
            },
          },
          orderBy: { paidAt: 'desc' },
          take: TAKE,
        }),
        this.prisma.cashBookEntry.findMany({
          where: {
            businessId: scope.businessId,
            ...(tsRange ? { occurredAt: tsRange } : {}),
            ...(branchScope ? { branchId: branchScope } : {}),
          },
          select: {
            id: true,
            direction: true,
            amount: true,
            currency: true,
            reason: true,
            reference: true,
            occurredAt: true,
            branchId: true,
            branch: { select: { name: true } },
          },
          orderBy: { occurredAt: 'desc' },
          take: TAKE,
        }),
        scope.businessWide
          ? this.prisma.supplierLedgerEntry.findMany({
              where: {
                businessId: scope.businessId,
                kind: 'PAYMENT',
                ...(tsRange ? { occurredAt: tsRange } : {}),
              },
              select: {
                id: true,
                amount: true,
                currency: true,
                method: true,
                reference: true,
                occurredAt: true,
                supplier: { select: { name: true } },
              },
              orderBy: { occurredAt: 'desc' },
              take: TAKE,
            })
          : Promise.resolve([]),
        this.prisma.business.findUnique({
          where: { id: scope.businessId },
          select: { defaultCurrency: true },
        }),
      ]);

    const fallbackCurrency = business?.defaultCurrency ?? 'ETB';
    const money = (v: Prisma.Decimal | number | string) => Number(dec(v).toFixed(2));

    interface Entry {
      id: string;
      kind: string;
      label: string;
      reference?: string;
      amount: number;
      currency: string;
      status: string;
      branchId: string | null;
      branchName?: string;
      at: string;
    }
    const entries: Entry[] = [];

    for (const s of sales) {
      entries.push({
        id: `sale:${s.id}`,
        kind: 'sale',
        label: `Sale ${s.receiptNumber}`,
        reference: s.receiptNumber,
        amount: money(s.total),
        currency: s.currency,
        status: 'COMPLETED',
        branchId: s.branchId,
        branchName: s.branch?.name,
        at: s.completedAt.toISOString(),
      });
    }
    for (const r of refunds) {
      entries.push({
        id: `refund:${r.id}`,
        kind: 'refund',
        label: `Refund ${r.number}`,
        reference: r.number,
        amount: -money(r.amount),
        currency: r.currency,
        status: 'COMPLETED',
        branchId: r.branchId,
        branchName: r.branch?.name,
        at: (r.completedAt ?? new Date(0)).toISOString(),
      });
    }
    for (const e of expenses) {
      entries.push({
        id: `expense:${e.id}`,
        kind: 'expense',
        label: e.title,
        reference: e.category,
        amount: -money(e.amount),
        currency: e.currency,
        status: e.status,
        branchId: e.branchId,
        branchName: e.branch?.name,
        at: e.expenseDate.toISOString(),
      });
    }
    for (const p of salaryPayments) {
      const emp = p.salaryRecord.employee.fullName;
      entries.push({
        id: `salary_payment:${p.id}`,
        kind: 'salary_payment',
        label: `Salary — ${emp}`,
        reference: p.reference ?? `${p.salaryRecord.periodType} ${p.salaryRecord.periodKey}`,
        amount: -money(p.amount),
        currency: fallbackCurrency,
        status: 'PAID',
        branchId: null,
        at: p.paidAt.toISOString(),
      });
    }
    for (const p of supplierPayments) {
      entries.push({
        id: `supplier_payment:${p.id}`,
        kind: 'supplier_payment',
        label: `Supplier payment — ${p.supplier.name}`,
        reference: p.reference ?? p.number ?? p.purchaseOrder?.number,
        amount: -money(p.amount),
        currency: p.currency,
        status: 'PAID',
        branchId: p.purchaseOrder?.branchId ?? null,
        branchName: p.purchaseOrder?.branch?.name,
        at: (p.paidAt ?? p.createdAt).toISOString(),
      });
    }
    for (const c of cashEntries) {
      const isIn = c.direction === 'IN';
      entries.push({
        id: `cash_entry:${c.id}`,
        kind: isIn ? 'cash_in' : 'cash_out',
        label: `Cash ${isIn ? 'in' : 'out'} — ${c.reason}`,
        reference: c.reference,
        amount: isIn ? money(c.amount) : -money(c.amount),
        currency: c.currency,
        status: 'RECORDED',
        branchId: c.branchId,
        branchName: c.branch?.name,
        at: c.occurredAt.toISOString(),
      });
    }
    for (const l of ledgerPayments) {
      entries.push({
        id: `supplier_ledger:${l.id}`,
        kind: 'supplier_payment',
        label: `Supplier payment — ${l.supplier.name}`,
        reference: l.reference,
        amount: -money(l.amount),
        currency: l.currency,
        status: 'RECORDED',
        branchId: null,
        at: l.occurredAt.toISOString(),
      });
    }

    const type = opts.type && opts.type !== 'all' ? opts.type : null;
    const q = opts.q?.trim().toLowerCase();
    const filtered = entries.filter((e) => {
      if (type && e.kind !== type) return false;
      if (q) {
        const hay = `${e.label} ${e.reference ?? ''} ${e.branchName ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    filtered.sort((a, b) => b.at.localeCompare(a.at));

    const page = Math.max(1, opts.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, opts.pageSize ?? 50));
    const start = (page - 1) * pageSize;
    return {
      items: filtered.slice(start, start + pageSize),
      total: filtered.length,
      page,
      pageSize,
    };
  }
}
