import { userName } from '../../common/user-name';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { MembershipService } from '../../business/services/membership.service';
import { InventoryService } from '../../inventory/services/inventory.service';
import { hasPermission } from '../../business/permission-policy';
import type {
  CashEntryQueryDto,
  CreateCashEntryDto,
  CreateSupplierLedgerDto,
  SupplierLedgerQueryDto,
} from '../dto/finance.dto';

const dec = (v: Prisma.Decimal | number | string) => new Prisma.Decimal(v);
const num = (v: Prisma.Decimal | number | null | undefined) =>
  v === null || v === undefined ? 0 : Number(v);

const ENTRY_INCLUDE = {
  branch: { select: { id: true, name: true } },
  recordedBy: { select: { user: { select: { firstName: true, lastName: true } } } },
} as const;

const LEDGER_INCLUDE = {
  supplier: { select: { id: true, name: true, code: true } },
  recordedBy: { select: { user: { select: { firstName: true, lastName: true } } } },
} as const;

function cashEntryToDto(e: {
  id: string;
  businessId: string;
  branchId: string;
  direction: string;
  amount: Prisma.Decimal;
  currency: string;
  reason: string;
  occurredAt: Date;
  reference: string;
  notes: string | null;
  branch?: { id: string; name: string } | null;
  recordedBy?: { user: { firstName: string; lastName: string } } | null;
  createdAt: Date;
}) {
  return {
    id: e.id,
    businessId: e.businessId,
    branchId: e.branchId,
    branchName: e.branch?.name,
    direction: e.direction === 'IN' ? 'IN' : 'OUT',
    amount: num(e.amount),
    currency: e.currency,
    reason: e.reason,
    occurredAt: e.occurredAt.toISOString(),
    reference: e.reference,
    notes: e.notes ?? undefined,
    recordedBy: e.recordedBy ? userName(e.recordedBy.user) : undefined,
    createdAt: e.createdAt.toISOString(),
  };
}

function ledgerEntryToDto(e: {
  id: string;
  businessId: string;
  supplierId: string;
  kind: string;
  amount: Prisma.Decimal;
  currency: string;
  method: string | null;
  occurredAt: Date;
  reference: string;
  notes: string | null;
  supplier?: { id: string; name: string; code: string } | null;
  recordedBy?: { user: { firstName: string; lastName: string } } | null;
  createdAt: Date;
}) {
  return {
    id: e.id,
    businessId: e.businessId,
    supplierId: e.supplierId,
    supplierName: e.supplier?.name,
    supplierCode: e.supplier?.code,
    kind: e.kind === 'OWED' ? 'OWED' : 'PAYMENT',
    amount: num(e.amount),
    currency: e.currency,
    method: e.method ?? undefined,
    occurredAt: e.occurredAt.toISOString(),
    reference: e.reference,
    notes: e.notes ?? undefined,
    recordedBy: e.recordedBy ? userName(e.recordedBy.user) : undefined,
    createdAt: e.createdAt.toISOString(),
  };
}

/**
 * Money management records — non-POS cash book entries and the standalone
 * supplier payable ledger. These are operational money-in/money-out
 * records only: they never execute payments, never touch POS register
 * sessions and never create a second accounting ledger.
 *
 * Authorization mirrors the rest of finance admin:
 * - cash entries require `expenses.manage` (owner-only) + the `expenses`
 *   plan feature on writes;
 * - supplier ledger writes require `suppliers.manage` (owner-only) + the
 *   `purchasing` plan feature; reads additionally allow reports/suppliers
 *   viewers because balances are already exposed via finance reports.
 */
@Injectable()
export class MoneyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly membershipService: MembershipService,
    private readonly inventory: InventoryService,
  ) {}

  private async effectivePermissions(userId: string, businessId: string) {
    const membership = await this.membershipService.validateBusinessAccess(userId, businessId);
    const permissions = await this.membershipService.getUserPermissions(userId, businessId);
    return {
      membership,
      effective: membership.isOwner ? [...permissions, '*'] : permissions,
    };
  }

  private requirePerm(effective: string[], permission: string, label: string) {
    if (!effective.includes('*') && !hasPermission(effective, permission)) {
      throw new ForbiddenException(`${permission} permission required for ${label}`);
    }
  }

  private async requireAnyPerm(
    userId: string,
    businessId: string,
    permissions: string[],
    label: string,
  ) {
    const { effective } = await this.effectivePermissions(userId, businessId);
    const ok = effective.includes('*') || permissions.some((p) => hasPermission(effective, p));
    if (!ok) throw new ForbiddenException(`${label} is not permitted`);
    return effective;
  }

  // -- Cash book entries ---------------------------------------------------------

  async listCashEntries(userId: string, businessId: string, query: CashEntryQueryDto) {
    await this.requireAnyPerm(userId, businessId, ['expenses.manage'], 'Cash management');
    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 25, 100);

    const where: Prisma.CashBookEntryWhereInput = {
      businessId,
      ...(query.branchId ? { branchId: query.branchId } : {}),
      ...(query.direction && query.direction !== 'all' ? { direction: query.direction } : {}),
      ...(query.reason ? { reason: query.reason } : {}),
      ...(query.q
        ? {
            OR: [
              { reference: { contains: query.q, mode: 'insensitive' } },
              { notes: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(query.from || query.to
        ? {
            occurredAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(`${query.to}T23:59:59.999Z`) } : {}),
            },
          }
        : {}),
    };

    const [rows, total, agg] = await Promise.all([
      this.prisma.cashBookEntry.findMany({
        where,
        include: ENTRY_INCLUDE,
        orderBy: { occurredAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.cashBookEntry.count({ where }),
      this.prisma.cashBookEntry.groupBy({
        by: ['direction'],
        where,
        _sum: { amount: true },
      }),
    ]);

    const totalIn = num(agg.find((a) => a.direction === 'IN')?._sum.amount);
    const totalOut = num(agg.find((a) => a.direction === 'OUT')?._sum.amount);
    return {
      items: rows.map(cashEntryToDto),
      total,
      page,
      pageSize,
      totalIn,
      totalOut,
      net: totalIn - totalOut,
    };
  }

  async createCashEntry(userId: string, businessId: string, dto: CreateCashEntryDto) {
    const { membership, effective } = await this.effectivePermissions(userId, businessId);
    this.requirePerm(effective, 'expenses.manage', 'cash management');
    await this.membershipService.validateBranchAccess(userId, businessId, dto.branchId);

    const currency = (
      await this.prisma.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { defaultCurrency: true },
      })
    ).defaultCurrency;

    const entry = await this.prisma.$transaction(async (tx) => {
      const reference = await this.inventory.nextDocumentNumber(tx, businessId, 'CASH', () =>
        tx.cashBookEntry.count({ where: { businessId } }),
      );
      return tx.cashBookEntry.create({
        data: {
          businessId,
          branchId: dto.branchId,
          direction: dto.direction,
          amount: dec(dto.amount),
          currency,
          reason: dto.reason.trim(),
          occurredAt: dto.occurredAt ? new Date(dto.occurredAt) : new Date(),
          reference,
          notes: dto.notes ?? null,
          recordedByMembershipId: membership.membershipId,
        },
        include: ENTRY_INCLUDE,
      });
    });
    return cashEntryToDto(entry);
  }

  // -- Supplier payable ledger -----------------------------------------------------

  async listSupplierLedger(userId: string, businessId: string, query: SupplierLedgerQueryDto) {
    await this.requireAnyPerm(
      userId,
      businessId,
      ['suppliers.manage', 'purchasing.manage', 'reports.view', 'reports.branch'],
      'Supplier ledger',
    );
    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 25, 100);

    const where: Prisma.SupplierLedgerEntryWhereInput = {
      businessId,
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
      ...(query.kind && query.kind !== 'all' ? { kind: query.kind } : {}),
      ...(query.q
        ? {
            OR: [
              { reference: { contains: query.q, mode: 'insensitive' } },
              { notes: { contains: query.q, mode: 'insensitive' } },
              { supplier: { name: { contains: query.q, mode: 'insensitive' } } },
            ],
          }
        : {}),
      ...(query.from || query.to
        ? {
            occurredAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(`${query.to}T23:59:59.999Z`) } : {}),
            },
          }
        : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.supplierLedgerEntry.findMany({
        where,
        include: LEDGER_INCLUDE,
        orderBy: { occurredAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.supplierLedgerEntry.count({ where }),
    ]);
    return {
      items: rows.map(ledgerEntryToDto),
      total,
      page,
      pageSize,
    };
  }

  /** Outstanding position per supplier — recorded amounts only, never fabricated. */
  async supplierLedgerSummary(userId: string, businessId: string) {
    await this.requireAnyPerm(
      userId,
      businessId,
      ['suppliers.manage', 'purchasing.manage', 'reports.view', 'reports.branch'],
      'Supplier ledger',
    );
    const grouped = await this.prisma.supplierLedgerEntry.groupBy({
      by: ['supplierId', 'kind'],
      where: { businessId },
      _sum: { amount: true },
    });
    const suppliers = await this.prisma.supplier.findMany({
      where: { businessId },
      select: { id: true, name: true, code: true },
    });
    const nameById = new Map(suppliers.map((s) => [s.id, s]));
    const bySupplier = new Map<
      string,
      {
        supplierId: string;
        supplierName: string;
        supplierCode?: string;
        owed: number;
        paid: number;
      }
    >();
    for (const g of grouped) {
      const cur =
        bySupplier.get(g.supplierId) ??
        (() => {
          const s = nameById.get(g.supplierId);
          return {
            supplierId: g.supplierId,
            supplierName: s?.name ?? g.supplierId,
            supplierCode: s?.code,
            owed: 0,
            paid: 0,
          };
        })();
      if (g.kind === 'OWED') cur.owed += num(g._sum.amount);
      else cur.paid += num(g._sum.amount);
      bySupplier.set(g.supplierId, cur);
    }
    const items = [...bySupplier.values()]
      .map((i) => ({ ...i, outstanding: Math.max(0, i.owed - i.paid) }))
      .sort((a, b) => b.outstanding - a.outstanding);
    return {
      items,
      totalOutstanding: items.reduce((a, i) => a + i.outstanding, 0),
    };
  }

  async createSupplierLedgerEntry(
    userId: string,
    businessId: string,
    dto: CreateSupplierLedgerDto,
  ) {
    const { membership, effective } = await this.effectivePermissions(userId, businessId);
    this.requirePerm(effective, 'suppliers.manage', 'supplier ledger');

    const supplier = await this.prisma.supplier.findFirst({
      where: { businessId, id: dto.supplierId },
      select: { id: true, status: true },
    });
    if (!supplier) throw new NotFoundException('Supplier not found');

    const currency = (
      await this.prisma.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { defaultCurrency: true },
      })
    ).defaultCurrency;

    const entry = await this.prisma.$transaction(async (tx) => {
      if (dto.kind === 'PAYMENT') {
        // Payments record money already paid — cap at the recorded outstanding
        // balance so a payment can never exceed what is owed.
        const agg = await tx.supplierLedgerEntry.groupBy({
          by: ['kind'],
          where: { businessId, supplierId: dto.supplierId },
          _sum: { amount: true },
        });
        const owed = num(agg.find((a) => a.kind === 'OWED')?._sum.amount);
        const paid = num(agg.find((a) => a.kind === 'PAYMENT')?._sum.amount);
        const outstanding = owed - paid;
        if (dec(dto.amount).gt(dec(outstanding))) {
          throw new BadRequestException(
            `Payment ${num(dto.amount)} exceeds the outstanding balance ${outstanding}`,
          );
        }
      }
      const reference = await this.inventory.nextDocumentNumber(tx, businessId, 'SPL', () =>
        tx.supplierLedgerEntry.count({ where: { businessId } }),
      );
      return tx.supplierLedgerEntry.create({
        data: {
          businessId,
          supplierId: dto.supplierId,
          kind: dto.kind,
          amount: dec(dto.amount),
          currency,
          method: dto.kind === 'PAYMENT' ? (dto.method ?? 'CASH') : null,
          occurredAt: dto.occurredAt ? new Date(dto.occurredAt) : new Date(),
          reference,
          notes: dto.notes ?? null,
          recordedByMembershipId: membership.membershipId,
        },
        include: LEDGER_INCLUDE,
      });
    });
    return ledgerEntryToDto(entry);
  }
}
