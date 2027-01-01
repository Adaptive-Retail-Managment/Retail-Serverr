import { userName } from '../../common/user-name';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PaymentMethod, Prisma, ProductStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../database/prisma.service';
import { MembershipService } from '../../business/services/membership.service';
import { hasPermission } from '../../business/permission-policy';
import { InventoryService } from '../../inventory/services/inventory.service';
import { IdempotencyService } from '../../inventory/services/idempotency.service';
import { StockLedgerService } from '../../inventory/services/stock-ledger.service';
import type { CreateReturnDto, CreateSaleDto, SaleQueryDto, VoidSaleDto } from '../dto/sales.dto';

type Tx = Prisma.TransactionClient;
const dec = (v: Prisma.Decimal | number | string) => new Prisma.Decimal(v);
const num = (v: Prisma.Decimal | number | null | undefined) =>
  v === null || v === undefined ? 0 : Number(v);

const SALE_INCLUDE = {
  branch: { select: { id: true, name: true, code: true } },
  cashierMembership: { select: { user: { select: { firstName: true, lastName: true } } } },
  lines: {
    include: {
      variant: {
        select: {
          id: true,
          sku: true,
          name: true,
          product: { select: { id: true, name: true, sku: true } },
        },
      },
    },
  },
  payments: true,
  receipt: { select: { receiptNumber: true, printedAt: true, reprintCount: true } },
} as const;

type SaleRow = Prisma.SaleGetPayload<{ include: typeof SALE_INCLUDE }>;

/** Date-only upper bounds are inclusive — extend to end of day (UTC). */
function endOfDayParam(value: string): Date {
  const d = new Date(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) d.setUTCHours(23, 59, 59, 999);
  return d;
}

function saleToDto(s: SaleRow, returnedQty?: Map<string, number>) {
  const items = s.lines.map((l) => ({
    lineId: l.id,
    variantId: l.variantId,
    productId: l.variant.product.id,
    productName: l.productNameSnapshot,
    productSku: l.skuSnapshot,
    variantName: l.variant.name,
    variantSku: l.variant.sku,
    qty: num(l.quantity),
    returnedQty: returnedQty?.get(l.id) ?? 0,
    unitPrice: num(l.unitPrice),
    discountAmount: num(l.discountAmount),
    lineTotal: num(l.lineTotal),
  }));
  return {
    id: s.id,
    businessId: s.businessId,
    branchId: s.branchId,
    branchName: s.branch.name,
    receiptNumber: s.receipt?.receiptNumber ?? s.receiptNumber,
    receiptNo: s.receipt?.receiptNumber ?? s.receiptNumber,
    status: s.status.toLowerCase(),
    origin: s.origin,
    cashierMembershipId: s.cashierMembershipId,
    cashierName: userName(s.cashierMembership.user),
    items,
    itemCount: items.reduce((a, i) => a + i.qty, 0),
    subtotal: num(s.subtotal),
    discount: num(s.discountTotal),
    tax: 0, // no tax column — totals are tax-exclusive
    total: num(s.total),
    paidTotal: num(s.paidTotal),
    changeTotal: num(s.changeTotal),
    currency: s.currency,
    payments: s.payments.map((p) => ({
      id: p.id,
      method: p.method,
      amount: num(p.amount),
      reference: p.reference,
      status: p.status.toLowerCase(),
    })),
    clientTransactionId: s.operationId,
    createdAt: s.completedAt.toISOString(),
  };
}

/** Server-side price resolution: branch override → default price list → error. */
async function resolvePrice(
  tx: Tx | PrismaService,
  businessId: string,
  branchId: string,
  variantId: string,
): Promise<Prisma.Decimal> {
  const now = new Date();
  const override = await tx.branchPriceOverride.findFirst({
    where: {
      businessId,
      branchId,
      variantId,
      effectiveFrom: { lte: now },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
    },
    orderBy: { effectiveFrom: 'desc' },
    select: { amount: true },
  });
  if (override) return override.amount;

  const listPrice = await tx.productPrice.findFirst({
    where: {
      businessId,
      variantId,
      effectiveFrom: { lte: now },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
      priceList: { isDefault: true, status: 'ACTIVE' },
    },
    orderBy: { effectiveFrom: 'desc' },
    select: { amount: true },
  });
  if (listPrice) return listPrice.amount;

  throw new BadRequestException(`Variant ${variantId} has no sellable price`);
}

@Injectable()
export class SalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly membership: MembershipService,
    private readonly inventory: InventoryService,
    private readonly idem: IdempotencyService,
    private readonly ledger: StockLedgerService,
  ) {}

  /**
   * Till operations require pos.access. sales.view alone (MANAGER / OWNER
   * oversight) does not grant permission to move physical stock —
   * checkout is a physical stock operation.
   */
  private async requirePos(userId: string, businessId: string, branchId?: string) {
    const membership = await this.membership.validateBusinessAccess(userId, businessId);
    const permissions = await this.membership.getUserPermissions(userId, businessId);
    const effective = membership.isOwner
      ? [...permissions, 'pos.access', 'sales.view']
      : permissions;
    if (!hasPermission(effective, 'pos.access')) {
      throw new ForbiddenException('POS access required');
    }
    if (branchId) {
      await this.membership.validateBranchAccess(userId, businessId, branchId);
    }
    return membership;
  }

  private async requireSalesView(userId: string, businessId: string) {
    const membership = await this.membership.validateBusinessAccess(userId, businessId);
    const permissions = await this.membership.getUserPermissions(userId, businessId);
    const effective = membership.isOwner
      ? [...permissions, 'pos.access', 'sales.view']
      : permissions;
    if (!hasPermission(effective, 'sales.view') && !hasPermission(effective, 'pos.access')) {
      throw new ForbiddenException('Sales view permission required');
    }
    return membership;
  }

  /** Void is an oversight action — sales.view only, never bare pos.access. */
  private async requireSalesManage(userId: string, businessId: string) {
    const membership = await this.membership.validateBusinessAccess(userId, businessId);
    const permissions = await this.membership.getUserPermissions(userId, businessId);
    const effective = membership.isOwner
      ? [...permissions, 'pos.access', 'sales.view']
      : permissions;
    if (!hasPermission(effective, 'sales.view')) {
      throw new ForbiddenException('Sales management permission required');
    }
    return membership;
  }

  // ------------------------------------------------------------------ sellable

  async listSellable(userId: string, businessId: string, branchId: string) {
    await this.requirePos(userId, businessId, branchId);
    const balances = await this.prisma.stockBalance.findMany({
      where: {
        businessId,
        branchId,
        // Archived products/variants keep balance rows for audit — they are
        // not sellable and must not appear at the till.
        variant: {
          status: ProductStatus.ACTIVE,
          archivedAt: null,
          product: { status: ProductStatus.ACTIVE, archivedAt: null },
        },
      },
      include: {
        variant: {
          select: {
            id: true,
            sku: true,
            name: true,
            product: { select: { id: true, name: true, sku: true, categoryId: true } },
          },
        },
      },
    });
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { type: true },
    });
    const items = [];
    for (const b of balances) {
      const available = num(b.quantityOnHand) - num(b.quantityReserved);
      if (available <= 0) continue; // out of stock — hidden from till
      let price: number;
      try {
        price = num(await resolvePrice(this.prisma, businessId, branchId, b.variantId));
      } catch {
        continue; // unpriced variants are not sellable
      }
      items.push({
        productId: b.variant.product.id,
        variantId: b.variant.id,
        name: b.variant.product.name,
        sku: b.variant.product.sku,
        variantName: b.variant.name,
        variantSku: b.variant.sku,
        categoryId: b.variant.product.categoryId ?? undefined,
        industry: business?.type ?? '',
        price,
        unit: 'unit',
        available,
        lowStock: available <= 5,
        outOfStock: false,
      });
    }
    return items;
  }

  // ------------------------------------------------------------------ checkout

  async checkout(
    userId: string,
    businessId: string,
    branchId: string,
    dto: CreateSaleDto,
  ): Promise<Record<string, unknown>> {
    const membership = await this.requirePos(userId, businessId, branchId);
    const currency = (
      await this.prisma.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { defaultCurrency: true },
      })
    ).defaultCurrency;

    const replay = await this.idem.replay<Record<string, unknown>>(
      businessId,
      dto.idempotencyKey ?? dto.clientTransactionId,
      { branchId, ...dto },
    );
    if (replay) return replay;

    // Exactly one payment form: legacy single `payment` or split `payments`.
    if (dto.payment && dto.payments?.length) {
      throw new BadRequestException('Provide either payment or payments, not both');
    }
    if (!dto.payment && !dto.payments?.length) {
      throw new BadRequestException('Payment details are required');
    }

    return this.prisma.$transaction(async (tx) => {
      const key = dto.idempotencyKey ?? dto.clientTransactionId;
      await this.idem.begin(tx, businessId, key, { branchId, ...dto });

      // Attach a register session: explicit shiftId is validated; otherwise the
      // caller's own OPEN session on this branch is attached automatically.
      let shift: { id: string; terminalId: string } | null = null;
      if (dto.shiftId) {
        const s = await tx.cashierShift.findFirst({
          where: { businessId, id: dto.shiftId },
          select: {
            id: true,
            branchId: true,
            terminalId: true,
            status: true,
            cashierMembershipId: true,
          },
        });
        if (!s || s.branchId !== branchId) {
          throw new BadRequestException('Register session not found for this branch');
        }
        if (s.status !== 'OPEN') {
          throw new ConflictException('Register session is not open');
        }
        if (s.cashierMembershipId !== membership.membershipId) {
          throw new ForbiddenException('Register session belongs to another cashier');
        }
        shift = s;
      } else {
        shift = await tx.cashierShift.findFirst({
          where: {
            businessId,
            branchId,
            cashierMembershipId: membership.membershipId,
            status: 'OPEN',
          },
          orderBy: { openedAt: 'desc' },
          select: { id: true, terminalId: true },
        });
      }

      // Aggregate duplicate variant lines.
      const qtyByVariant = new Map<string, number>();
      for (const l of dto.lines) {
        if (!(l.quantity > 0)) throw new BadRequestException('Quantities must be positive');
        qtyByVariant.set(l.variantId, (qtyByVariant.get(l.variantId) ?? 0) + l.quantity);
      }
      const variantIds = [...qtyByVariant.keys()];
      const variants = await this.inventory.validateVariants(tx, businessId, variantIds);

      // Current weighted-average cost per variant — snapshotted onto each
      // sale line so COGS stays historically correct when costs change later.
      const costBalances = await tx.stockBalance.findMany({
        where: { businessId, branchId, variantId: { in: variantIds } },
        select: { variantId: true, averageUnitCost: true },
      });
      const avgCostByVariant = new Map(costBalances.map((b) => [b.variantId, b.averageUnitCost]));

      // Server-side pricing — never trust client totals.
      const priced: {
        variantId: string;
        qty: number;
        unitPrice: Prisma.Decimal;
        lineTotal: Prisma.Decimal;
        info: {
          productId: string;
          productName: string;
          productSku: string;
          variantName: string;
          variantSku: string;
        };
      }[] = [];
      let subtotal = new Prisma.Decimal(0);
      for (const [variantId, qty] of qtyByVariant) {
        const info = variants.get(variantId);
        if (!info) throw new BadRequestException('Unknown variant');
        const unitPrice = await resolvePrice(tx, businessId, branchId, variantId);
        const lineTotal = unitPrice.times(qty);
        subtotal = subtotal.plus(lineTotal);
        priced.push({
          variantId,
          qty,
          unitPrice,
          lineTotal,
          info: {
            productId: info.productId,
            productName: info.productName,
            productSku: info.productSku,
            variantName: info.name,
            variantSku: info.sku,
          },
        });
      }

      const discount = dec(dto.discount ?? 0);
      if (discount.lt(0) || discount.gt(subtotal)) {
        throw new BadRequestException('Discount must be between 0 and the subtotal');
      }
      const total = subtotal.minus(discount);

      // Normalize payments into rows against the computed total. Split
      // payments must sum exactly to the total; a lone `payment` covers it.
      const paymentRows: {
        method: PaymentMethod;
        amount: Prisma.Decimal;
        reference: string | null;
      }[] = [];
      let change = new Prisma.Decimal(0);
      if (dto.payments?.length) {
        let splitSum = new Prisma.Decimal(0);
        for (const p of dto.payments) {
          const amount = dec(p.amount ?? -1);
          if (amount.lte(0)) {
            throw new BadRequestException('Split payment amounts must be positive');
          }
          splitSum = splitSum.plus(amount);
          if (p.method === 'CASH') {
            const tendered = dec(p.amountTendered ?? amount);
            if (tendered.lt(amount)) {
              throw new BadRequestException('Amount tendered is less than the cash payment');
            }
            change = change.plus(tendered.minus(amount));
          }
          paymentRows.push({ method: p.method, amount, reference: p.reference ?? null });
        }
        if (!splitSum.equals(total)) {
          throw new BadRequestException('Split payments must sum to the sale total');
        }
      } else {
        const p = dto.payment!;
        if (p.method === 'CASH') {
          const tendered = dec(p.amountTendered ?? -1);
          if (tendered.lt(total)) {
            throw new BadRequestException('Amount tendered is less than the total');
          }
          change = tendered.minus(total);
        }
        paymentRows.push({ method: p.method, amount: total, reference: p.reference ?? null });
      }
      // Only the cash component increases physical drawer cash.
      const cashReceived = paymentRows
        .filter((r) => r.method === 'CASH')
        .reduce((acc, r) => acc.plus(r.amount), new Prisma.Decimal(0));

      // Deduct stock FIRST inside the same tx — insufficient stock aborts all.
      const occurredAt = new Date();
      const saleId = randomUUID();
      for (const p of priced) {
        const unitCost = avgCostByVariant.get(p.variantId) ?? null;
        await this.ledger.applyDelta(tx, {
          businessId,
          branchId,
          variantId: p.variantId,
          delta: -p.qty,
          type: 'SALE',
          referenceType: 'SALE',
          referenceId: saleId,
          reason: 'POS sale',
          unitCost: unitCost ?? undefined,
          totalCost: unitCost !== null ? unitCost.times(p.qty) : undefined,
          actorMembershipId: membership.membershipId,
          occurredAt,
        });
      }

      const receiptNo = await this.inventory.nextDocumentNumber(tx, businessId, 'RCP', () =>
        tx.sale.count({ where: { businessId } }),
      );

      const sale = await tx.sale.create({
        data: {
          id: saleId,
          businessId,
          branchId,
          cashierMembershipId: membership.membershipId,
          shiftId: shift?.id ?? null,
          terminalId: shift?.terminalId ?? null,
          receiptNumber: receiptNo,
          status: 'COMPLETED',
          origin: dto.clientTransactionId ? 'OFFLINE_SYNC' : 'ONLINE',
          operationId: dto.clientTransactionId ?? null,
          offlineDeviceId: null,
          subtotal,
          discountTotal: discount,
          total,
          paidTotal: total,
          changeTotal: change,
          currency,
          completedAt: occurredAt,
          lines: {
            create: priced.map((p) => ({
              variantId: p.variantId,
              productNameSnapshot: p.info.productName,
              skuSnapshot: p.info.variantSku || p.info.productSku,
              quantity: p.qty,
              unitPrice: p.unitPrice,
              discountAmount: discount.times(p.lineTotal.div(subtotal)),
              lineTotal: p.lineTotal,
              unitCostSnapshot: avgCostByVariant.get(p.variantId) ?? null,
            })),
          },
          payments: {
            create: paymentRows.map((p) => ({
              method: p.method,
              amount: p.amount,
              currency,
              reference: p.reference,
              status: 'CAPTURED' as const,
            })),
          },
        },
        select: { id: true },
      });

      await tx.receipt.create({
        data: { businessId, saleId: sale.id, receiptNumber: receiptNo },
      });

      // Cash takings land in the register session's cash movements so the
      // expected drawer balance at close is computed server-side. Only the
      // cash component of (possibly split) payments counts — change given
      // back never entered the drawer.
      if (shift && cashReceived.gt(0)) {
        await tx.shiftCashMovement.create({
          data: {
            businessId,
            shiftId: shift.id,
            type: 'SALE',
            amount: cashReceived,
            currency,
            reason: `Sale ${receiptNo}`,
            recordedByUserId: membership.membershipId,
            occurredAt,
          },
        });
      }

      const row = await tx.sale.findUniqueOrThrow({
        where: { businessId_id: { businessId, id: sale.id } },
        include: SALE_INCLUDE,
      });
      const response = saleToDto(row);
      await this.idem.complete(tx, businessId, key, response);
      return response;
    });
  }

  // ------------------------------------------------------------------ queries

  async listSales(userId: string, businessId: string, query: SaleQueryDto) {
    const membership = await this.requireSalesView(userId, businessId);
    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 20, 100);

    // Till-only users (pos.access without sales.view) see just their own
    // sales — same scoping as the demo service. An explicit cashier filter
    // from an oversight role is honored; it cannot widen a cashier's scope.
    const permissions = await this.membership.getUserPermissions(userId, businessId);
    const effective = membership.isOwner
      ? [...permissions, 'pos.access', 'sales.view']
      : permissions;
    const ownSalesOnly = !hasPermission(effective, 'sales.view');
    const cashierFilter = ownSalesOnly ? membership.membershipId : query.cashierMembershipId;

    const methodParam = query.method && query.method !== 'all' ? query.method.toUpperCase() : null;
    const method =
      methodParam && (Object.values(PaymentMethod) as string[]).includes(methodParam)
        ? (methodParam as PaymentMethod)
        : null;

    const where: Prisma.SaleWhereInput = {
      businessId,
      ...(query.branchId ? { branchId: query.branchId } : {}),
      ...(cashierFilter ? { cashierMembershipId: cashierFilter } : {}),
      ...(query.status && query.status !== 'all'
        ? { status: query.status.toUpperCase() as Prisma.SaleWhereInput['status'] }
        : {}),
      ...(method ? { payments: { some: { method } } } : {}),
      ...(query.from || query.to
        ? {
            completedAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: endOfDayParam(query.to) } : {}),
            },
          }
        : {}),
      ...(query.q
        ? {
            OR: [
              { receiptNumber: { contains: query.q, mode: 'insensitive' } },
              {
                lines: {
                  some: { productNameSnapshot: { contains: query.q, mode: 'insensitive' } },
                },
              },
            ],
          }
        : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.sale.findMany({
        where,
        include: SALE_INCLUDE,
        orderBy: { completedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.sale.count({ where }),
    ]);
    return { items: rows.map((r) => saleToDto(r)), total, page, pageSize };
  }

  async getSale(userId: string, businessId: string, saleId: string) {
    await this.requireSalesView(userId, businessId);
    const sale = await this.prisma.sale.findFirst({
      where: { businessId, id: saleId },
      include: SALE_INCLUDE,
    });
    if (!sale) return null;
    // Returned quantities per line for returnable-qty display.
    const returnLines = await this.prisma.returnLine.findMany({
      where: {
        businessId,
        saleId,
        returnRequest: { status: { notIn: ['REJECTED', 'CANCELLED'] } },
      },
      select: { saleLineId: true, quantityRequested: true, quantityApproved: true },
    });
    const returned = new Map<string, number>();
    for (const rl of returnLines) {
      returned.set(
        rl.saleLineId,
        (returned.get(rl.saleLineId) ?? 0) + num(rl.quantityApproved ?? rl.quantityRequested),
      );
    }
    return saleToDto(sale, returned);
  }

  // ------------------------------------------------------------------ void

  async voidSale(
    userId: string,
    businessId: string,
    saleId: string,
    dto: VoidSaleDto,
  ): Promise<Record<string, unknown>> {
    await this.requireSalesManage(userId, businessId);
    const membership = await this.membership.validateBusinessAccess(userId, businessId);

    return this.prisma.$transaction(async (tx) => {
      const sale = await tx.sale.findFirst({
        where: { businessId, id: saleId },
        include: { lines: true, payments: true, voidRecord: true },
      });
      if (!sale) throw new NotFoundException('Sale not found');
      await this.membership.validateBranchAccess(userId, businessId, sale.branchId);
      if (sale.status === 'VOIDED') throw new ConflictException('Sale is already voided');
      if (sale.voidRecord) throw new ConflictException('Sale already has a void record');

      const occurredAt = new Date();
      // Restore stock for every line (same-day void = full reversal) at the
      // original snapped cost so inventory value is preserved.
      for (const line of sale.lines) {
        await this.ledger.applyDelta(tx, {
          businessId,
          branchId: sale.branchId,
          variantId: line.variantId,
          delta: line.quantity,
          type: 'RETURN',
          referenceType: 'SALE_VOID',
          referenceId: sale.id,
          reason: `Void: ${dto.reason}`,
          unitCost: line.unitCostSnapshot ?? undefined,
          actorMembershipId: membership.membershipId,
          occurredAt,
        });
      }
      await tx.saleVoid.create({
        data: {
          businessId,
          saleId: sale.id,
          reason: dto.reason,
          requestedByUserId: membership.membershipId,
        },
      });
      await tx.sale.update({
        where: { businessId_id: { businessId, id: sale.id } },
        data: { status: 'VOIDED', voidedAt: occurredAt, version: { increment: 1 } },
      });
      // A voided sale returns its captured cash to the customer — reverse the
      // full cash component (split payments included) in the register
      // session's movements so expected cash stays accurate.
      const cashRefund = sale.payments
        .filter((p) => p.method === 'CASH' && p.status === 'CAPTURED')
        .reduce((acc, p) => acc.plus(dec(p.amount)), new Prisma.Decimal(0));
      if (sale.shiftId && cashRefund.gt(0)) {
        await tx.shiftCashMovement.create({
          data: {
            businessId,
            shiftId: sale.shiftId,
            type: 'REFUND',
            amount: cashRefund,
            currency: sale.currency,
            reason: `Void ${sale.receiptNumber}: ${dto.reason}`,
            recordedByUserId: membership.membershipId,
            occurredAt,
          },
        });
      }
      const row = await tx.sale.findUniqueOrThrow({
        where: { businessId_id: { businessId, id: sale.id } },
        include: SALE_INCLUDE,
      });
      return saleToDto(row);
    });
  }

  // ------------------------------------------------------------------ returns

  async createReturn(
    userId: string,
    businessId: string,
    saleId: string,
    dto: CreateReturnDto,
  ): Promise<Record<string, unknown>> {
    const membership = await this.requirePos(userId, businessId);

    const replay = await this.idem.replay<Record<string, unknown>>(businessId, dto.idempotencyKey, {
      saleId,
      ...dto,
    });
    if (replay) return replay;

    return this.prisma.$transaction(async (tx) => {
      await this.idem.begin(tx, businessId, dto.idempotencyKey, { saleId, ...dto });

      const sale = await tx.sale.findFirst({
        where: { businessId, id: saleId },
        include: { lines: true },
      });
      if (!sale) throw new NotFoundException('Sale not found');
      await this.membership.validateBranchAccess(userId, businessId, sale.branchId);
      if (sale.status !== 'COMPLETED') {
        throw new ConflictException('Only completed sales can be returned');
      }

      // Prior non-rejected returns reduce returnable qty.
      const prior = await tx.returnLine.findMany({
        where: {
          businessId,
          saleId,
          returnRequest: { status: { notIn: ['REJECTED', 'CANCELLED'] } },
        },
        select: { saleLineId: true, quantityRequested: true, quantityApproved: true },
      });
      const returnedMap = new Map<string, Prisma.Decimal>();
      for (const p of prior) {
        returnedMap.set(
          p.saleLineId,
          (returnedMap.get(p.saleLineId) ?? new Prisma.Decimal(0)).plus(
            p.quantityApproved ?? p.quantityRequested,
          ),
        );
      }

      const lineById = new Map(sale.lines.map((l) => [l.id, l]));
      let refundTotal = new Prisma.Decimal(0);
      const prepared: {
        saleLineId: string;
        quantity: number;
        restock: boolean;
        amount: Prisma.Decimal;
      }[] = [];

      for (const rl of dto.lines) {
        const line = lineById.get(rl.saleLineId);
        if (!line) throw new BadRequestException('Return line does not belong to this sale');
        const already = returnedMap.get(rl.saleLineId) ?? new Prisma.Decimal(0);
        const remaining = line.quantity.minus(already);
        if (dec(rl.quantity).gt(remaining)) {
          throw new BadRequestException(
            `Cannot return more than sold: ${num(remaining)} remaining on a line`,
          );
        }
        const amount = line.unitPrice.times(rl.quantity);
        refundTotal = refundTotal.plus(amount);
        prepared.push({
          saleLineId: rl.saleLineId,
          quantity: rl.quantity,
          restock: rl.restock !== false,
          amount,
        });
      }

      const number = await this.inventory.nextDocumentNumber(tx, businessId, 'RET', () =>
        tx.returnRequest.count({ where: { businessId } }),
      );
      const occurredAt = new Date();

      const ret = await tx.returnRequest.create({
        data: {
          businessId,
          branchId: sale.branchId,
          saleId: sale.id,
          number,
          status: 'APPROVED',
          reason: dto.lines[0]?.reason ?? 'customer return',
          requestedByUserId: membership.membershipId,
          approvedByUserId: membership.membershipId,
          approvedAt: occurredAt,
          lines: {
            create: prepared.map((p) => {
              const line = lineById.get(p.saleLineId)!;
              return {
                saleLineId: p.saleLineId,
                quantityRequested: p.quantity,
                quantityApproved: p.quantity,
                inspectionResult: 'ACCEPTED',
                restockQuantity: p.restock ? p.quantity : 0,
                unitPrice: line.unitPrice,
              };
            }),
          },
        },
        select: { id: true },
      });

      // Restock approved units through the ledger; refund record for audit.
      for (const p of prepared) {
        const line = lineById.get(p.saleLineId)!;
        if (p.restock) {
          await this.ledger.applyDelta(tx, {
            businessId,
            branchId: sale.branchId,
            variantId: line.variantId,
            delta: p.quantity,
            type: 'RETURN',
            referenceType: 'SALE_RETURN',
            referenceId: ret.id,
            reason: `Return ${number}`,
            unitCost: line.unitCostSnapshot ?? undefined,
            actorMembershipId: membership.membershipId,
            occurredAt,
          });
        }
      }

      const refundNo = await this.inventory.nextDocumentNumber(tx, businessId, 'RFD', () =>
        tx.refund.count({ where: { businessId } }),
      );
      await tx.refund.create({
        data: {
          businessId,
          branchId: sale.branchId,
          returnId: ret.id,
          saleId: sale.id,
          number: refundNo,
          amount: refundTotal,
          currency: sale.currency,
          method: dto.refundMethod,
          status: 'COMPLETED',
          approvedByUserId: membership.membershipId,
          idempotencyKey: dto.idempotencyKey ?? null,
          completedAt: occurredAt,
        },
      });
      // Cash refunds against a shifted sale reduce the drawer balance.
      if (dto.refundMethod === 'CASH' && sale.shiftId) {
        await tx.shiftCashMovement.create({
          data: {
            businessId,
            shiftId: sale.shiftId,
            type: 'REFUND',
            amount: refundTotal,
            currency: sale.currency,
            reason: `Return ${number}`,
            recordedByUserId: membership.membershipId,
            occurredAt,
          },
        });
      }
      await tx.returnRequest.update({
        where: { businessId_id: { businessId, id: ret.id } },
        data: { status: 'COMPLETED' },
      });

      const response = { id: ret.id, number, status: 'completed', refundTotal: num(refundTotal) };
      await this.idem.complete(tx, businessId, dto.idempotencyKey, response);
      return response;
    });
  }

  async listReturns(userId: string, businessId: string) {
    await this.requireSalesView(userId, businessId);
    const rows = await this.prisma.returnRequest.findMany({
      where: { businessId },
      include: {
        sale: { select: { receiptNumber: true } },
        lines: {
          include: { saleLine: { select: { variantId: true, productNameSnapshot: true } } },
        },
      },
      orderBy: { requestedAt: 'desc' },
      take: 200,
    });
    return rows.map((r) => ({
      id: r.id,
      businessId: r.businessId,
      branchId: r.branchId,
      saleId: r.saleId,
      receiptNo: r.sale.receiptNumber,
      status:
        r.status === 'COMPLETED' ? 'approved' : r.status === 'REJECTED' ? 'rejected' : 'approved',
      lines: r.lines.map((l) => ({
        saleLineId: l.saleLineId,
        variantId: l.saleLine.variantId,
        productName: l.saleLine.productNameSnapshot,
        qty: num(l.quantityApproved ?? l.quantityRequested),
        reason: r.reason,
        resellable: Number(l.quantityApproved ?? l.quantityRequested) > 0,
      })),
      createdAt: r.requestedAt.toISOString(),
    }));
  }
}
