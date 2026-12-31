import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PaymentMethod, Prisma, SupplierStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { MembershipService } from '../../business/services/membership.service';
import { hasPermission } from '../../business/permission-policy';
import { InventoryService } from '../../inventory/services/inventory.service';
import { IdempotencyService } from '../../inventory/services/idempotency.service';
import { StockLedgerService } from '../../inventory/services/stock-ledger.service';
import type {
  PoInputDto,
  ReceiveLineDto,
  PoQueryDto,
  ReceiveDeliveryDto,
  RecordSupplierPaymentDto,
  SupplierInputDto,
  SupplierQueryDto,
} from '../dto/purchasing.dto';

type Tx = Prisma.TransactionClient;
const dec = (v: Prisma.Decimal | number | string) => new Prisma.Decimal(v);
const num = (v: Prisma.Decimal | number | null | undefined) =>
  v === null || v === undefined ? 0 : Number(v);

const PO_INCLUDE = {
  branch: { select: { id: true, name: true, code: true } },
  supplier: { select: { id: true, name: true, code: true } },
  lines: {
    where: { supersededAt: null },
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
} as const;

type PoRow = Prisma.PurchaseOrderGetPayload<{ include: typeof PO_INCLUDE }>;

/** Map DB status → frontend contract (SENT == 'ordered'). */
function poStatus(s: string): string {
  if (s === 'SENT') return 'ordered';
  if (s === 'CONFIRMED') return 'ordered';
  return s.toLowerCase();
}

const SUPPLIER_INCLUDE = {
  contacts: {
    where: { isPrimary: true },
    take: 1,
    select: { name: true, isPrimary: true },
  },
} as const;

function supplierToDto(s: {
  id: string;
  businessId: string;
  code: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  taxId: string | null;
  paymentTermsDays: number | null;
  notes: string | null;
  status: string;
  contacts?: { name: string; isPrimary: boolean }[];
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: s.id,
    businessId: s.businessId,
    code: s.code,
    name: s.name,
    contactPerson: s.contacts?.find((c) => c.isPrimary)?.name,
    email: s.email ?? undefined,
    phone: s.phone ?? undefined,
    address: s.address ?? undefined,
    taxId: s.taxId ?? undefined,
    paymentTermsDays: s.paymentTermsDays ?? undefined,
    notes: s.notes ?? undefined,
    status: s.status === 'ACTIVE' ? 'active' : 'inactive',
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

async function receivedByLine(
  tx: Tx | PrismaService,
  businessId: string,
  poId: string,
): Promise<
  Map<string, { received: Prisma.Decimal; accepted: Prisma.Decimal; rejected: Prisma.Decimal }>
> {
  const rows = await tx.goodsReceiptLine.groupBy({
    by: ['purchaseOrderLineId'],
    where: {
      businessId,
      purchaseOrderId: poId,
      receipt: { status: { in: ['POSTED', 'PARTIALLY_ACCEPTED', 'ACCEPTED'] } },
    },
    _sum: { receivedQuantity: true, acceptedQuantity: true, rejectedQuantity: true },
  });
  const map = new Map<
    string,
    { received: Prisma.Decimal; accepted: Prisma.Decimal; rejected: Prisma.Decimal }
  >();
  for (const r of rows) {
    map.set(r.purchaseOrderLineId, {
      received: r._sum.receivedQuantity ?? new Prisma.Decimal(0),
      accepted: r._sum.acceptedQuantity ?? new Prisma.Decimal(0),
      rejected: r._sum.rejectedQuantity ?? new Prisma.Decimal(0),
    });
  }
  return map;
}

function poToDto(
  po: PoRow,
  received?: Map<
    string,
    { received: Prisma.Decimal; accepted: Prisma.Decimal; rejected: Prisma.Decimal }
  >,
) {
  const rec = received ?? new Map();
  const lines = po.lines.map((l) => {
    const r = rec.get(l.id);
    const accepted = r?.accepted ?? new Prisma.Decimal(0);
    const rejected = r?.rejected ?? new Prisma.Decimal(0);
    const outstanding = l.orderedQuantity.minus(accepted).minus(rejected);
    return {
      id: l.id,
      variantId: l.variantId,
      productId: l.variant.product.id,
      productName: l.variant.product.name,
      productSku: l.variant.product.sku,
      variantName: l.variant.name,
      variantSku: l.variant.sku,
      orderedQty: num(l.orderedQuantity),
      unitCost: num(l.unitCost),
      acceptedQty: num(accepted),
      rejectedQty: num(rejected),
      receivedQty: num(r?.received ?? new Prisma.Decimal(0)),
      outstandingQty: Math.max(0, num(outstanding)),
      lineTotal: num(l.lineTotal),
      notes: l.notes ?? undefined,
    };
  });
  return {
    id: po.id,
    businessId: po.businessId,
    branchId: po.branchId,
    branchName: po.branch.name,
    supplierId: po.supplierId,
    supplierName: po.supplier.name,
    supplierCode: po.supplier.code,
    poNumber: po.number,
    number: po.number,
    status: poStatus(po.status),
    dbStatus: po.status,
    expectedDeliveryDate: po.expectedAt ? po.expectedAt.toISOString().slice(0, 10) : undefined,
    expectedAt: po.expectedAt?.toISOString() ?? undefined,
    notes: po.notes ?? undefined,
    lines,
    subtotal: num(po.subtotal),
    discount: 0,
    tax: 0,
    total: num(po.total),
    currency: po.currency,
    createdBy: po.createdByUserId ?? undefined,
    approvedByUserId: po.approvedByUserId ?? undefined,
    approvedAt: po.approvedAt?.toISOString(),
    sentAt: po.sentAt?.toISOString(),
    closedAt: po.closedAt?.toISOString(),
    createdAt: po.createdAt.toISOString(),
    updatedAt: po.updatedAt.toISOString(),
  };
}

@Injectable()
export class PurchasingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly membership: MembershipService,
    private readonly inventory: InventoryService,
    private readonly idem: IdempotencyService,
    private readonly ledger: StockLedgerService,
  ) {}

  private async perms(userId: string, businessId: string) {
    const m = await this.membership.validateBusinessAccess(userId, businessId);
    const p = await this.membership.getUserPermissions(userId, businessId);
    return { membership: m, permissions: m.isOwner ? [...p, '*'] : p };
  }

  private can(permissions: string[], ...codes: string[]) {
    return permissions.includes('*') || codes.some((c) => hasPermission(permissions, c));
  }

  private async requireView(userId: string, businessId: string) {
    const { membership, permissions } = await this.perms(userId, businessId);
    if (!this.can(permissions, 'purchasing.manage', 'purchasing.records', 'purchasing.prepare')) {
      throw new ForbiddenException('Purchasing view permission required');
    }
    return membership;
  }

  private async requireWrite(userId: string, businessId: string, branchId?: string) {
    const { membership, permissions } = await this.perms(userId, businessId);
    if (!this.can(permissions, 'purchasing.manage', 'purchasing.records', 'purchasing.prepare')) {
      throw new ForbiddenException('Purchasing permission required');
    }
    if (branchId) await this.membership.validateBranchAccess(userId, businessId, branchId);
    return membership;
  }

  private async requireApprove(userId: string, businessId: string) {
    const { membership, permissions } = await this.perms(userId, businessId);
    if (!this.can(permissions, 'purchasing.manage')) {
      throw new ForbiddenException('Purchase order approval requires purchasing.manage');
    }
    return membership;
  }

  private async requireReceive(userId: string, businessId: string, branchId: string) {
    const { membership, permissions } = await this.perms(userId, businessId);
    if (!this.can(permissions, 'inventory.manage', 'inventory.physical')) {
      throw new ForbiddenException('Receiving requires physical inventory permission');
    }
    await this.membership.validateBranchAccess(userId, businessId, branchId);
    return membership;
  }

  // ------------------------------------------------------------------ suppliers

  async listSuppliers(userId: string, businessId: string, query: SupplierQueryDto) {
    await this.requireView(userId, businessId);
    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 20, 100);
    const where: Prisma.SupplierWhereInput = {
      businessId,
      ...(query.status && query.status !== 'all' ? { status: query.status as SupplierStatus } : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: 'insensitive' } },
              { code: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.supplier.findMany({
        where,
        include: SUPPLIER_INCLUDE,
        orderBy: { name: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.supplier.count({ where }),
    ]);
    return { items: rows.map(supplierToDto), total, page, pageSize };
  }

  async getSupplier(userId: string, businessId: string, supplierId: string) {
    await this.requireView(userId, businessId);
    const s = await this.prisma.supplier.findFirst({
      where: { businessId, id: supplierId },
      include: SUPPLIER_INCLUDE,
    });
    return s ? supplierToDto(s) : null;
  }

  async createSupplier(userId: string, businessId: string, dto: SupplierInputDto) {
    const { permissions } = await this.perms(userId, businessId);
    if (!this.can(permissions, 'suppliers.manage', 'purchasing.manage')) {
      throw new ForbiddenException('Supplier management permission required');
    }
    const code =
      dto.code ??
      (await this.inventory.nextDocumentNumber(
        this.prisma as unknown as Tx,
        businessId,
        'SUP',
        async () => this.prisma.supplier.count({ where: { businessId } }),
      ));
    const s = await this.prisma.supplier.create({
      data: {
        businessId,
        code,
        name: dto.name,
        email: dto.email,
        phone: dto.phone,
        address: dto.address,
        taxId: dto.taxId,
        paymentTermsDays: dto.paymentTermsDays,
        notes: dto.notes,
      },
    });
    const contactName = dto.contactPerson?.trim();
    if (contactName) {
      await this.prisma.supplierContact.create({
        data: { businessId, supplierId: s.id, name: contactName, isPrimary: true },
      });
    }
    const created = await this.prisma.supplier.findFirstOrThrow({
      where: { businessId, id: s.id },
      include: SUPPLIER_INCLUDE,
    });
    return supplierToDto(created);
  }

  async updateSupplier(
    userId: string,
    businessId: string,
    supplierId: string,
    dto: SupplierInputDto,
  ) {
    const { permissions } = await this.perms(userId, businessId);
    if (!this.can(permissions, 'suppliers.manage', 'purchasing.manage')) {
      throw new ForbiddenException('Supplier management permission required');
    }
    const s = await this.prisma.supplier.findFirst({ where: { businessId, id: supplierId } });
    if (!s) throw new NotFoundException('Supplier not found');
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.supplier.update({
        where: { businessId_id: { businessId, id: supplierId } },
        data: {
          name: dto.name,
          email: dto.email,
          phone: dto.phone,
          address: dto.address,
          taxId: dto.taxId,
          paymentTermsDays: dto.paymentTermsDays,
          notes: dto.notes,
        },
      });
      if (dto.contactPerson !== undefined) {
        const name = dto.contactPerson?.trim() ?? '';
        await tx.supplierContact.deleteMany({
          where: { businessId, supplierId, isPrimary: true },
        });
        if (name) {
          await tx.supplierContact.create({
            data: { businessId, supplierId, name, isPrimary: true },
          });
        }
      }
      return tx.supplier.findFirstOrThrow({
        where: { businessId, id: row.id },
        include: SUPPLIER_INCLUDE,
      });
    });
    return supplierToDto(updated);
  }

  async setSupplierStatus(userId: string, businessId: string, supplierId: string, status: string) {
    const { permissions } = await this.perms(userId, businessId);
    if (!this.can(permissions, 'suppliers.manage', 'purchasing.manage')) {
      throw new ForbiddenException('Supplier management permission required');
    }
    const s = await this.prisma.supplier.update({
      where: { businessId_id: { businessId, id: supplierId } },
      data: { status: status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE' },
      include: SUPPLIER_INCLUDE,
    });
    return supplierToDto(s);
  }

  // ------------------------------------------------------------------ POs

  private async computePoLines(
    tx: Tx,
    businessId: string,
    lines: NonNullable<PoInputDto['lines']>,
  ) {
    const variantIds = [...new Set(lines.map((l) => l.variantId))];
    await this.inventory.validateVariants(tx, businessId, variantIds);
    const out: {
      variantId: string;
      orderedQuantity: number;
      unitCost: number;
      lineTotal: Prisma.Decimal;
      notes?: string;
    }[] = [];
    for (const l of lines) {
      const unitCost = l.unitCost ?? 0;
      out.push({
        variantId: l.variantId,
        orderedQuantity: l.orderedQuantity,
        unitCost,
        lineTotal: new Prisma.Decimal(unitCost).times(l.orderedQuantity),
        notes: l.notes,
      });
    }
    return out;
  }

  async createOrder(userId: string, businessId: string, dto: PoInputDto) {
    const membership = await this.requireWrite(userId, businessId, dto.branchId);

    const replay = await this.idem.replay<Record<string, unknown>>(
      businessId,
      dto.idempotencyKey,
      dto as unknown as Record<string, unknown>,
    );
    if (replay) return replay;

    return this.prisma.$transaction(async (tx) => {
      await this.idem.begin(
        tx,
        businessId,
        dto.idempotencyKey,
        dto as unknown as Record<string, unknown>,
      );

      const supplier = await tx.supplier.findFirst({
        where: { businessId, id: dto.supplierId, status: 'ACTIVE' },
      });
      if (!supplier) throw new BadRequestException('Supplier not found or inactive');

      const lines = dto.lines?.length ? await this.computePoLines(tx, businessId, dto.lines) : [];
      if (!lines.length) throw new BadRequestException('At least one order line is required');

      const subtotal = lines.reduce((a, l) => a.plus(l.lineTotal), new Prisma.Decimal(0));
      const discount = dec(dto.discount ?? 0);
      if (discount.gt(subtotal)) {
        throw new BadRequestException('Discount cannot exceed the order subtotal');
      }
      const total = subtotal.minus(discount);
      const currency = (
        await tx.business.findUniqueOrThrow({
          where: { id: businessId },
          select: { defaultCurrency: true },
        })
      ).defaultCurrency;
      const number = await this.inventory.nextDocumentNumber(tx, businessId, 'PO', () =>
        tx.purchaseOrder.count({ where: { businessId } }),
      );

      const po = await tx.purchaseOrder.create({
        data: {
          businessId,
          branchId: dto.branchId,
          supplierId: dto.supplierId,
          number,
          status: 'DRAFT',
          currency,
          subtotal,
          total,
          expectedAt: dto.expectedAt ? new Date(dto.expectedAt) : null,
          createdByUserId: membership.membershipId,
          notes: dto.notes,
          lines: {
            create: lines.map((l) => ({
              variantId: l.variantId,
              orderedQuantity: l.orderedQuantity,
              unitCost: l.unitCost,
              lineTotal: l.lineTotal,
              notes: l.notes ?? null,
            })),
          },
        },
        include: PO_INCLUDE,
      });
      const received = await receivedByLine(tx, businessId, po.id);
      const response = poToDto(po, received);
      await this.idem.complete(tx, businessId, dto.idempotencyKey, response);
      return response;
    });
  }

  async listOrders(userId: string, businessId: string, query: PoQueryDto) {
    await this.requireView(userId, businessId);
    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 20, 100);
    const statusMap: Record<string, string> = {
      draft: 'DRAFT',
      pending_approval: 'PENDING_APPROVAL',
      approved: 'APPROVED',
      ordered: 'SENT',
      partially_received: 'PARTIALLY_RECEIVED',
      received: 'RECEIVED',
      cancelled: 'CANCELLED',
    };
    const where: Prisma.PurchaseOrderWhereInput = {
      businessId,
      ...(query.branchId ? { branchId: query.branchId } : {}),
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
      ...(query.status && query.status !== 'all' && statusMap[query.status]
        ? { status: statusMap[query.status] as Prisma.PurchaseOrderWhereInput['status'] }
        : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
      ...(query.q ? { number: { contains: query.q, mode: 'insensitive' } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.purchaseOrder.findMany({
        where,
        include: PO_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.purchaseOrder.count({ where }),
    ]);
    const items = await Promise.all(
      rows.map(async (po) => poToDto(po, await receivedByLine(this.prisma, businessId, po.id))),
    );
    return { items, total, page, pageSize };
  }

  async getOrder(userId: string, businessId: string, orderId: string) {
    await this.requireView(userId, businessId);
    const po = await this.prisma.purchaseOrder.findFirst({
      where: { businessId, id: orderId },
      include: PO_INCLUDE,
    });
    if (!po) return null;
    return poToDto(po, await receivedByLine(this.prisma, businessId, po.id));
  }

  async updateOrder(userId: string, businessId: string, orderId: string, dto: PoInputDto) {
    await this.requireWrite(userId, businessId, dto.branchId);
    return this.prisma.$transaction(async (tx) => {
      const po = await tx.purchaseOrder.findFirst({
        where: { businessId, id: orderId },
        include: { lines: true },
      });
      if (!po) throw new NotFoundException('Purchase order not found');
      if (po.status !== 'DRAFT') {
        throw new ConflictException('Only draft orders can be edited');
      }
      const lines = await this.computePoLines(tx, businessId, dto.lines ?? []);
      if (!lines.length) throw new BadRequestException('At least one order line is required');
      const subtotal = lines.reduce((a, l) => a.plus(l.lineTotal), new Prisma.Decimal(0));
      const discount = dec(dto.discount ?? 0);
      if (discount.gt(subtotal)) throw new BadRequestException('Discount exceeds subtotal');

      // Supersede old lines (revision history preserved).
      await tx.purchaseOrderLine.updateMany({
        where: { businessId, purchaseOrderId: po.id, supersededAt: null },
        data: { supersededAt: new Date() },
      });
      const nextRevision = po.currentRevision + 1;
      await tx.purchaseOrderLine.createMany({
        data: lines.map((l) => ({
          businessId,
          purchaseOrderId: po.id,
          revisionNumber: nextRevision,
          variantId: l.variantId,
          orderedQuantity: l.orderedQuantity,
          unitCost: l.unitCost,
          lineTotal: l.lineTotal,
          notes: l.notes ?? null,
        })),
      });
      const updated = await tx.purchaseOrder.update({
        where: { businessId_id: { businessId, id: orderId } },
        data: {
          branchId: dto.branchId,
          supplierId: dto.supplierId,
          expectedAt: dto.expectedAt ? new Date(dto.expectedAt) : null,
          notes: dto.notes,
          subtotal,
          total: subtotal.minus(discount),
          currentRevision: nextRevision,
          version: { increment: 1 },
        },
        include: PO_INCLUDE,
      });
      return poToDto(updated);
    });
  }

  private async transition(
    userId: string,
    businessId: string,
    orderId: string,
    action: 'submit' | 'approve' | 'reject' | 'place' | 'cancel',
    opts: { reason?: string; key?: string } = {},
  ): Promise<Record<string, unknown>> {
    // Permission tier per action.
    if (action === 'approve' || action === 'reject') {
      await this.requireApprove(userId, businessId);
    } else {
      const po = await this.prisma.purchaseOrder.findFirst({
        where: { businessId, id: orderId },
        select: { branchId: true },
      });
      if (!po) throw new NotFoundException('Purchase order not found');
      await this.requireWrite(userId, businessId, po.branchId);
    }

    const replay = await this.idem.replay<Record<string, unknown>>(businessId, opts.key, {
      orderId,
      action,
      reason: opts.reason,
    });
    if (replay) return replay;

    return this.prisma.$transaction(async (tx) => {
      await this.idem.begin(tx, businessId, opts.key, { orderId, action, reason: opts.reason });
      const po = await tx.purchaseOrder.findFirst({ where: { businessId, id: orderId } });
      if (!po) throw new NotFoundException('Purchase order not found');
      const membership = await this.membership.validateBusinessAccess(userId, businessId);
      const now = new Date();
      let data: Prisma.PurchaseOrderUpdateInput = {};

      switch (action) {
        case 'submit':
          if (po.status !== 'DRAFT')
            throw new ConflictException('Only draft orders can be submitted');
          data = { status: 'PENDING_APPROVAL' };
          break;
        case 'approve':
          if (po.status !== 'PENDING_APPROVAL') {
            throw new ConflictException('Only pending orders can be approved');
          }
          if (po.createdByUserId === membership.membershipId) {
            throw new ForbiddenException('You cannot approve a purchase order you created');
          }
          data = {
            status: 'APPROVED',
            approvedByUserId: membership.membershipId,
            approvedAt: now,
          };
          break;
        case 'reject':
          if (po.status !== 'PENDING_APPROVAL') {
            throw new ConflictException('Only pending orders can be rejected');
          }
          data = {
            status: 'CANCELLED',
            closedAt: now,
            notes: opts.reason ? `${po.notes ?? ''} [rejected: ${opts.reason}]`.trim() : po.notes,
          };
          break;
        case 'place':
          if (po.status !== 'APPROVED') {
            throw new ConflictException('Only approved orders can be placed');
          }
          data = { status: 'SENT', sentAt: now };
          break;
        case 'cancel': {
          const cancellable = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'CONFIRMED'];
          if (!cancellable.includes(po.status)) {
            throw new ConflictException('Order cannot be cancelled in its current state');
          }
          const receipts = await tx.goodsReceipt.count({
            where: { businessId, purchaseOrderId: po.id },
          });
          if (receipts > 0) {
            throw new ConflictException('Cannot cancel an order with recorded deliveries');
          }
          data = {
            status: 'CANCELLED',
            closedAt: now,
            notes: opts.reason ? `${po.notes ?? ''} [cancelled: ${opts.reason}]`.trim() : po.notes,
          };
          break;
        }
      }

      await tx.purchaseOrderApproval.create({
        data: {
          businessId,
          purchaseOrderId: po.id,
          decision: action === 'reject' ? 'REJECTED' : 'APPROVED',
          approvedByUserId: membership.membershipId,
          notes: opts.reason ?? action,
        },
      });
      const updated = await tx.purchaseOrder.update({
        where: { businessId_id: { businessId, id: orderId } },
        data: { ...data, version: { increment: 1 } },
        include: PO_INCLUDE,
      });
      const received = await receivedByLine(tx, businessId, po.id);
      const response = poToDto(updated, received);
      await this.idem.complete(tx, businessId, opts.key, response);
      return response;
    });
  }

  submitOrder(userId: string, businessId: string, orderId: string, key?: string) {
    return this.transition(userId, businessId, orderId, 'submit', { key });
  }
  approveOrder(userId: string, businessId: string, orderId: string, key?: string) {
    return this.transition(userId, businessId, orderId, 'approve', { key });
  }
  rejectOrder(userId: string, businessId: string, orderId: string, reason?: string, key?: string) {
    return this.transition(userId, businessId, orderId, 'reject', { reason, key });
  }
  placeOrder(userId: string, businessId: string, orderId: string, key?: string) {
    return this.transition(userId, businessId, orderId, 'place', { key });
  }
  cancelOrder(userId: string, businessId: string, orderId: string, reason?: string, key?: string) {
    return this.transition(userId, businessId, orderId, 'cancel', { reason, key });
  }

  // ------------------------------------------------------------------ receiving

  /**
   * Receive a delivery against an approved/ordered PO. Atomic: GoodsReceipt +
   * lines + per-line stock via StockLedgerService + batch creation + PO status
   * rollup. Over-receipt is rejected; idempotency key dedupes retries.
   */
  async receiveDelivery(
    userId: string,
    businessId: string,
    orderId: string,
    dto: ReceiveDeliveryDto,
  ): Promise<Record<string, unknown>> {
    const membership = await this.requireReceive(
      userId,
      businessId,
      (
        await this.prisma.purchaseOrder.findFirstOrThrow({
          where: { businessId, id: orderId },
          select: { branchId: true },
        })
      ).branchId,
    );

    const replay = await this.idem.replay<Record<string, unknown>>(businessId, dto.idempotencyKey, {
      orderId,
      ...dto,
    } as Record<string, unknown>);
    if (replay) return replay;

    return this.prisma.$transaction(async (tx) => {
      await this.idem.begin(tx, businessId, dto.idempotencyKey, {
        orderId,
        ...dto,
      } as Record<string, unknown>);

      const po = await tx.purchaseOrder.findFirst({
        where: { businessId, id: orderId },
        include: { lines: { where: { supersededAt: null } } },
      });
      if (!po) throw new NotFoundException('Purchase order not found');
      if (!['APPROVED', 'SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'].includes(po.status)) {
        throw new ConflictException(`Cannot receive against a ${po.status} order`);
      }

      // Outstanding per line = ordered − (accepted + rejected) already received.
      const prior = await receivedByLine(tx, businessId, po.id);
      const lineById = new Map(po.lines.map((l) => [l.id, l]));
      const inputs: ReceiveLineDto[] = dto.lines?.length
        ? dto.lines
        : po.lines.map((l) => ({ purchaseOrderLineId: l.id, receivedQuantity: 0 }));

      // Default: receive all outstanding when no lines specified.
      const prepared: {
        poLineId: string;
        variantId: string;
        received: Prisma.Decimal;
        accepted: Prisma.Decimal;
        rejected: Prisma.Decimal;
        unitCost: Prisma.Decimal;
        batchNumber?: string;
        expiryDate?: Date;
        rejectionReason?: string;
      }[] = [];

      for (const inp of inputs) {
        const line = lineById.get(inp.purchaseOrderLineId);
        if (!line) throw new BadRequestException('Receipt line does not belong to this order');
        const prev = prior.get(line.id);
        const consumed = (prev?.accepted ?? new Prisma.Decimal(0)).plus(
          prev?.rejected ?? new Prisma.Decimal(0),
        );
        const outstanding = line.orderedQuantity.minus(consumed);
        const receivedQty =
          inp.receivedQuantity > 0 || dto.lines?.length ? dec(inp.receivedQuantity) : outstanding;
        if (receivedQty.lt(0))
          throw new BadRequestException('Received quantity cannot be negative');
        if (receivedQty.gt(outstanding)) {
          throw new BadRequestException(
            `Over-receipt: ${num(receivedQty)} exceeds outstanding ${num(outstanding)} on a line`,
          );
        }
        if (receivedQty.isZero()) continue;

        const accepted =
          inp.acceptedQuantity !== undefined
            ? dec(inp.acceptedQuantity)
            : receivedQty.minus(inp.rejectedQuantity !== undefined ? dec(inp.rejectedQuantity) : 0);
        const rejected =
          inp.rejectedQuantity !== undefined
            ? dec(inp.rejectedQuantity)
            : receivedQty.minus(accepted);
        if (accepted.plus(rejected).gt(receivedQty)) {
          throw new BadRequestException('Accepted + rejected cannot exceed received quantity');
        }
        if (accepted.lt(0) || rejected.lt(0)) {
          throw new BadRequestException('Accepted/rejected quantities cannot be negative');
        }
        prepared.push({
          poLineId: line.id,
          variantId: line.variantId,
          received: receivedQty,
          accepted,
          rejected,
          unitCost: inp.unitCost !== undefined ? dec(inp.unitCost) : line.unitCost,
          batchNumber: inp.batchNumber,
          expiryDate: inp.expiryDate ? new Date(inp.expiryDate) : undefined,
          rejectionReason: inp.rejectionReason,
        });
      }
      if (!prepared.length) {
        throw new BadRequestException('Nothing to receive — all lines already fulfilled');
      }

      const occurredAt = new Date();
      const receiptNo = await this.inventory.nextDocumentNumber(tx, businessId, 'GR', () =>
        tx.goodsReceipt.count({ where: { businessId } }),
      );

      const receipt = await tx.goodsReceipt.create({
        data: {
          businessId,
          branchId: po.branchId,
          purchaseOrderId: po.id,
          number: receiptNo,
          status: 'POSTED',
          receivedByUserId: membership.membershipId,
          supplierDeliveryNote: dto.supplierDeliveryNote ?? null,
          notes: dto.notes,
        },
      });

      // GoodsReceiptLine rows carry composite FKs � create directly with all
      // scalar key fields (nested create cannot set them).
      const createdReceiptLines = [];
      for (const p of prepared) {
        createdReceiptLines.push(
          await tx.goodsReceiptLine.create({
            data: {
              businessId,
              branchId: po.branchId,
              purchaseOrderId: po.id,
              receiptId: receipt.id,
              purchaseOrderLineId: p.poLineId,
              variantId: p.variantId,
              receivedQuantity: p.received,
              acceptedQuantity: p.accepted,
              rejectedQuantity: p.rejected,
              unitCost: p.unitCost,
              batchNumber: p.batchNumber ?? null,
              expiryDate: p.expiryDate ?? null,
              rejectionReason: p.rejectionReason ?? null,
            },
          }),
        );
      }

      // Batches + stock for accepted quantities; rejected units audited only.
      for (const p of prepared) {
        if (p.accepted.gt(0)) {
          // Batch first when a batch number is supplied.
          let batchId: string | null = null;
          if (p.batchNumber) {
            const batch = await tx.inventoryBatch.upsert({
              where: {
                branchId_variantId_batchNumber: {
                  branchId: po.branchId,
                  variantId: p.variantId,
                  batchNumber: p.batchNumber,
                },
              },
              create: {
                businessId,
                branchId: po.branchId,
                variantId: p.variantId,
                batchNumber: p.batchNumber,
                expiryDate: p.expiryDate,
                receivedAt: occurredAt,
                unitCost: p.unitCost,
                currency: po.currency,
                quantityReceived: p.accepted,
                quantityRemaining: 0,
                status: 'ACTIVE',
              },
              update: {
                quantityReceived: { increment: p.accepted },
                ...(p.expiryDate ? { expiryDate: p.expiryDate } : {}),
              },
            });
            batchId = batch.id;
          }
          await this.ledger.applyDelta(tx, {
            businessId,
            branchId: po.branchId,
            variantId: p.variantId,
            delta: p.accepted.toNumber(),
            type: 'RECEIPT',
            referenceType: 'GOODS_RECEIPT',
            referenceId: receipt.id,
            reason: `PO ${po.number} receipt ${receiptNo}`,
            unitCost: p.unitCost,
            totalCost: p.unitCost.times(p.accepted),
            currency: po.currency,
            actorMembershipId: membership.membershipId,
            occurredAt,
            batchId: batchId ?? undefined,
          });
          // Rejected/damaged units are recorded but never stocked.
          if (p.rejected.gt(0)) {
            await this.ledger.applyDelta(tx, {
              businessId,
              branchId: po.branchId,
              variantId: p.variantId,
              delta: 0,
              type: 'ADJUSTMENT',
              referenceType: 'GOODS_RECEIPT',
              referenceId: receipt.id,
              reason: `Rejected on receipt ${receiptNo}: ${p.rejectionReason ?? 'quality'}`,
              actorMembershipId: membership.membershipId,
              occurredAt,
            });
          }
        }
      }

      // Link receipt lines to PO lines + update PO status.
      const allLines = await tx.purchaseOrderLine.findMany({
        where: { businessId, purchaseOrderId: po.id, supersededAt: null },
      });
      void createdReceiptLines; // purchaseOrderLineId already set at create

      const after = await receivedByLine(tx, businessId, po.id);
      const fullyReceived = allLines.every((l) => {
        const r = after.get(l.id);
        const consumed = (r?.accepted ?? new Prisma.Decimal(0)).plus(
          r?.rejected ?? new Prisma.Decimal(0),
        );
        return consumed.gte(l.orderedQuantity);
      });
      const anyReceived = [...after.values()].some(
        (r) => r.accepted.gt(0) || r.rejected.gt(0) || r.received.gt(0),
      );
      const newStatus = fullyReceived
        ? 'RECEIVED'
        : anyReceived
          ? 'PARTIALLY_RECEIVED'
          : po.status === 'SENT' || po.status === 'CONFIRMED'
            ? po.status
            : 'PARTIALLY_RECEIVED';
      const updated = await tx.purchaseOrder.update({
        where: { businessId_id: { businessId, id: po.id } },
        data: { status: newStatus, version: { increment: 1 } },
        include: PO_INCLUDE,
      });

      const response = {
        receipt: {
          id: receipt.id,
          number: receipt.number,
          status: receipt.status,
          receivedAt: receipt.receivedAt.toISOString(),
        },
        order: poToDto(updated, after),
      };
      await this.idem.complete(tx, businessId, dto.idempotencyKey, response);
      return response;
    });
  }

  async listDeliveries(userId: string, businessId: string, orderId: string) {
    await this.requireView(userId, businessId);
    const receipts = await this.prisma.goodsReceipt.findMany({
      where: { businessId, purchaseOrderId: orderId },
      include: { lines: true },
      orderBy: { receivedAt: 'desc' },
    });
    return receipts.map((r) => ({
      id: r.id,
      businessId: r.businessId,
      branchId: r.branchId,
      purchaseOrderId: r.purchaseOrderId,
      receiptNumber: r.number,
      status: r.status.toLowerCase(),
      supplierDeliveryNote: r.supplierDeliveryNote ?? undefined,
      notes: r.notes ?? undefined,
      lines: r.lines.map((l) => ({
        id: l.id,
        purchaseOrderLineId: l.purchaseOrderLineId,
        variantId: l.variantId,
        receivedQuantity: num(l.receivedQuantity),
        acceptedQuantity: num(l.acceptedQuantity),
        rejectedQuantity: num(l.rejectedQuantity),
        unitCost: num(l.unitCost),
        batchNumber: l.batchNumber ?? undefined,
        expiryDate: l.expiryDate?.toISOString().slice(0, 10),
      })),
      receivedAt: r.receivedAt.toISOString(),
    }));
  }

  // ------------------------------------------------------------------ payments

  /**
   * Payment summary for one PO: total, paid, balance and derived status.
   * Payments are settlements of the purchase liability — they never touch
   * stock, valuation or COGS.
   */
  private async paymentSummary(
    tx: Tx | PrismaService,
    businessId: string,
    purchaseOrderId: string,
    total: Prisma.Decimal,
  ) {
    const payments = await tx.supplierPayment.findMany({
      where: { businessId, purchaseOrderId, status: 'PAID' },
      select: {
        id: true,
        number: true,
        amount: true,
        paidAt: true,
        method: true,
        reference: true,
        notes: true,
      },
      orderBy: { paidAt: 'asc' },
    });
    const paid = payments.reduce((a, p) => a.plus(p.amount), new Prisma.Decimal(0));
    const balance = total.minus(paid);
    return {
      total: num(total),
      paid: num(paid),
      balance: Math.max(0, num(balance)),
      paymentStatus: balance.lte(0)
        ? 'paid'
        : paid.gt(0)
          ? 'partial'
          : total.gt(0)
            ? 'unpaid'
            : 'unpaid',
      payments: payments.map((p) => ({
        id: p.id,
        number: p.number,
        amount: num(p.amount),
        paidAt: p.paidAt?.toISOString(),
        method: p.method,
        reference: p.reference ?? undefined,
        notes: p.notes ?? undefined,
      })),
    };
  }

  async getPaymentSummary(userId: string, businessId: string, orderId: string) {
    await this.requireView(userId, businessId);
    const po = await this.prisma.purchaseOrder.findFirst({
      where: { businessId, id: orderId },
      select: { id: true, total: true },
    });
    if (!po) throw new NotFoundException('Purchase order not found');
    return this.paymentSummary(this.prisma, businessId, orderId, po.total);
  }

  async listPayments(userId: string, businessId: string, orderId: string) {
    await this.requireView(userId, businessId);
    const payments = await this.prisma.supplierPayment.findMany({
      where: { businessId, purchaseOrderId: orderId, status: 'PAID' },
      orderBy: { paidAt: 'asc' },
    });
    return payments.map((p) => ({
      id: p.id,
      number: p.number,
      amount: num(p.amount),
      currency: p.currency,
      method: p.method,
      reference: p.reference ?? undefined,
      paidAt: p.paidAt?.toISOString(),
      notes: p.notes ?? undefined,
      createdAt: p.createdAt.toISOString(),
    }));
  }

  /**
   * Record a full or partial supplier payment against a purchase order.
   * Atomic: the PO row is locked, the outstanding balance is recomputed
   * inside the transaction, and the payment can never exceed it. Creates a
   * PAID SupplierPayment — a liability settlement, NOT an operating expense.
   */
  async recordPayment(
    userId: string,
    businessId: string,
    orderId: string,
    dto: RecordSupplierPaymentDto,
  ) {
    const membership = await this.requireWrite(userId, businessId);
    const amount = dec(dto.amount);
    if (amount.lte(0)) throw new BadRequestException('Payment amount must be positive');

    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        {
          id: string;
          branchId: string;
          supplierId: string;
          total: Prisma.Decimal;
          currency: string;
          status: string;
        }[]
      >`
        SELECT "id", "branchId", "supplierId", "total", "currency", "status"
        FROM "PurchaseOrder"
        WHERE "businessId" = ${businessId}::uuid AND "id" = ${orderId}::uuid
        FOR UPDATE`;
      const po = rows[0];
      if (!po) throw new NotFoundException('Purchase order not found');
      await this.membership.validateBranchAccess(userId, businessId, po.branchId);
      if (po.status === 'CANCELLED' || po.status === 'DRAFT') {
        throw new ConflictException(`Cannot pay against a ${po.status.toLowerCase()} order`);
      }

      const paidRows = await tx.supplierPayment.aggregate({
        where: { businessId, purchaseOrderId: orderId, status: 'PAID' },
        _sum: { amount: true },
      });
      const paid = paidRows._sum.amount ?? new Prisma.Decimal(0);
      const remaining = po.total.minus(paid);
      if (amount.gt(remaining)) {
        throw new BadRequestException(
          `Payment ${num(amount)} exceeds the outstanding balance ${num(remaining)}`,
        );
      }

      const number = await this.inventory.nextDocumentNumber(tx, businessId, 'SP', () =>
        tx.supplierPayment.count({ where: { businessId } }),
      );
      const payment = await tx.supplierPayment.create({
        data: {
          businessId,
          supplierId: po.supplierId,
          purchaseOrderId: orderId,
          number,
          amount,
          currency: po.currency,
          method: (dto.method ?? 'BANK_TRANSFER') as PaymentMethod,
          status: 'PAID',
          paidAt: dto.paidAt ? new Date(dto.paidAt) : new Date(),
          reference: dto.reference ?? null,
          notes: dto.notes ?? null,
          recordedByUserId: membership.membershipId,
        },
      });

      const summary = await this.paymentSummary(tx, businessId, orderId, po.total);
      return {
        payment: {
          id: payment.id,
          number: payment.number,
          amount: num(payment.amount),
          method: payment.method,
          paidAt: payment.paidAt?.toISOString(),
        },
        ...summary,
      };
    });
  }

  /** Outstanding balance per supplier across all payable POs. */
  async getSupplierBalance(userId: string, businessId: string, supplierId: string) {
    await this.requireView(userId, businessId);
    const pos = await this.prisma.purchaseOrder.findMany({
      where: {
        businessId,
        supplierId,
        status: { notIn: ['DRAFT', 'CANCELLED'] },
      },
      select: { id: true, total: true, number: true, status: true },
    });
    const payments = await this.prisma.supplierPayment.findMany({
      where: {
        businessId,
        supplierId,
        status: 'PAID',
        purchaseOrderId: { in: pos.map((p) => p.id) },
      },
      select: { purchaseOrderId: true, amount: true },
    });
    const paidByPo = new Map<string, Prisma.Decimal>();
    for (const p of payments) {
      if (!p.purchaseOrderId) continue;
      paidByPo.set(
        p.purchaseOrderId,
        (paidByPo.get(p.purchaseOrderId) ?? new Prisma.Decimal(0)).plus(p.amount),
      );
    }
    let outstanding = new Prisma.Decimal(0);
    let purchased = new Prisma.Decimal(0);
    let paidTotal = new Prisma.Decimal(0);
    const orders = pos.map((po) => {
      const paid = paidByPo.get(po.id) ?? new Prisma.Decimal(0);
      const balance = po.total.minus(paid);
      purchased = purchased.plus(po.total);
      paidTotal = paidTotal.plus(paid);
      if (balance.gt(0)) outstanding = outstanding.plus(balance);
      return {
        purchaseOrderId: po.id,
        poNumber: po.number,
        poStatus: po.status,
        total: num(po.total),
        paid: num(paid),
        balance: Math.max(0, num(balance)),
      };
    });
    return {
      supplierId,
      purchaseTotal: num(purchased),
      paidTotal: num(paidTotal),
      outstanding: num(outstanding),
      orders,
    };
  }
}
