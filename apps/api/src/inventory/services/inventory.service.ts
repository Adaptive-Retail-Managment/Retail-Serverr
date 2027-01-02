import { userName } from '../../common/user-name';
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../database/prisma.service';
import { InventoryAccessService } from './inventory-access.service';
import { IdempotencyService } from './idempotency.service';
import { StockLedgerService } from './stock-ledger.service';
import { NotificationService } from '../../notifications/notification.service';
import type {
  BalanceQueryDto,
  BatchQueryDto,
  CreateAdjustmentDto,
  CreateReceiptDto,
  ExpiryQueryDto,
  MovementQueryDto,
  PageDto,
  QuarantineBatchDto,
} from '../dto/inventory.dto';

type Tx = Prisma.TransactionClient;

const num = (v: Prisma.Decimal | number | null | undefined) =>
  v === null || v === undefined ? 0 : Number(v);
const dec = (v: number) => new Prisma.Decimal(v);

interface VariantInfo {
  id: string;
  sku: string;
  name: string;
  productId: string;
  productName: string;
  productSku: string;
  categoryId: string | null;
  unitName: string | null;
}

const VARIANT_SELECT = {
  id: true,
  sku: true,
  name: true,
  unit: { select: { name: true } },
  product: {
    select: { id: true, name: true, sku: true, categoryId: true, status: true },
  },
} as const;

type VariantRow = Prisma.ProductVariantGetPayload<{ select: typeof VARIANT_SELECT }>;

function toVariantInfo(v: VariantRow): VariantInfo {
  return {
    id: v.id,
    sku: v.sku,
    name: v.name,
    productId: v.product.id,
    productName: v.product.name,
    productSku: v.product.sku,
    categoryId: v.product.categoryId,
    unitName: v.unit?.name ?? null,
  };
}

/**
 * InventoryService — read models + receipts + adjustments + batches/expiry.
 * Stocktakes and transfers live in their own services but share the ledger.
 */
@Injectable()
export class InventoryService {
  private readonly logger = new Logger(InventoryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: InventoryAccessService,
    private readonly idem: IdempotencyService,
    private readonly ledger: StockLedgerService,
    private readonly notifications: NotificationService,
  ) {}

  // -------------------------------------------------------------------------
  // Shared helpers
  // -------------------------------------------------------------------------

  private async businessCurrency(businessId: string): Promise<string> {
    const b = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { defaultCurrency: true, type: true },
    });
    if (!b) throw new NotFoundException('Business not found');
    return b.defaultCurrency;
  }

  /**
   * Validates that every variantId belongs to the business, is ACTIVE and
   * its product is not archived. Returns variant info keyed by variantId.
   */
  async validateVariants(
    tx: Tx | PrismaService,
    businessId: string,
    variantIds: string[],
  ): Promise<Map<string, VariantInfo>> {
    const unique = [...new Set(variantIds)];
    const rows = await tx.productVariant.findMany({
      where: {
        businessId,
        id: { in: unique },
        status: 'ACTIVE',
        archivedAt: null,
        product: { archivedAt: null },
      },
      select: VARIANT_SELECT,
    });
    if (rows.length !== unique.length) {
      throw new BadRequestException('One or more variants are invalid for this business');
    }
    return new Map(rows.map((r) => [r.id, toVariantInfo(r)]));
  }

  /** Restrict a requested branchId to the caller's accessible set. */
  private async scopeBranch(
    userId: string,
    businessId: string,
    branchId: string | undefined,
    accessible: string[],
  ): Promise<string | undefined> {
    if (!branchId) return undefined;
    if (!accessible.includes(branchId)) {
      await this.access.assertBranchAccess(userId, businessId, branchId); // throws
    }
    return branchId;
  }

  // -------------------------------------------------------------------------
  // Balances
  // -------------------------------------------------------------------------

  async listBalances(
    userId: string,
    businessId: string,
    query: BalanceQueryDto,
  ): Promise<PageDto<Record<string, unknown>>> {
    await this.access.requireView(userId, businessId);
    const accessible = await this.access.accessibleBranchIds(userId, businessId);
    // Zero accessible branches means the caller may see nothing — never fall
    // through to an unfiltered business-wide query.
    if (accessible.length === 0) {
      return { items: [], total: 0, page: query.page ?? 1, pageSize: query.pageSize ?? 20 };
    }
    const branchId = await this.scopeBranch(userId, businessId, query.branchId, accessible);

    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 20, 100);

    const where: Prisma.StockBalanceWhereInput = {
      businessId,
      ...(branchId ? { branchId } : accessible.length ? { branchId: { in: accessible } } : {}),
      ...(query.variantId ? { variantId: query.variantId } : {}),
      ...(query.productId ? { variant: { productId: query.productId } } : {}),
      ...(query.q
        ? {
            variant: {
              OR: [
                { name: { contains: query.q, mode: 'insensitive' } },
                { sku: { contains: query.q, mode: 'insensitive' } },
                { product: { name: { contains: query.q, mode: 'insensitive' } } },
                { product: { sku: { contains: query.q, mode: 'insensitive' } } },
              ],
            },
          }
        : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.stockBalance.findMany({
        where,
        include: {
          branch: { select: { id: true, name: true, code: true } },
          variant: {
            select: {
              ...VARIANT_SELECT,
              product: {
                select: {
                  id: true,
                  name: true,
                  sku: true,
                  categoryId: true,
                  status: true,
                },
              },
            },
          },
        },
        orderBy: [
          { variant: { product: { name: 'asc' } } },
          { variant: { name: 'asc' } },
          { branch: { name: 'asc' } },
        ],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.stockBalance.count({ where }),
    ]);

    // Quarantined quantities per (branch, variant) for the page.
    const keys = rows.map((r) => ({ branchId: r.branchId, variantId: r.variantId }));
    const quarantined = await this.quarantinedQuantities(businessId, keys);

    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { type: true },
    });

    return {
      items: rows.map((r) => {
        const v = toVariantInfo(r.variant);
        const q = quarantined.get(`${r.branchId}|${r.variantId}`) ?? 0;
        return {
          id: `${businessId}|${r.branchId}|${v.productId}|${v.id}`,
          balanceId: r.id,
          businessId,
          branchId: r.branchId,
          branchName: r.branch.name,
          branchCode: r.branch.code,
          productId: v.productId,
          variantId: v.id,
          productName: v.productName,
          productSku: v.productSku,
          variantName: v.name,
          variantSku: v.sku,
          categoryId: v.categoryId ?? undefined,
          industry: business?.type ?? '',
          unitName: v.unitName ?? undefined,
          onHand: num(r.quantityOnHand),
          reserved: num(r.quantityReserved),
          inTransit: num(r.quantityInTransit),
          quarantined: q,
          available: num(r.quantityOnHand) - num(r.quantityReserved),
          updatedAt: r.updatedAt.toISOString(),
        };
      }),
      total,
      page,
      pageSize,
    };
  }

  /** Single balance lookup by branch + product + optional variant. */
  async getBalance(
    userId: string,
    businessId: string,
    branchId: string,
    productId: string,
    variantId?: string,
  ): Promise<Record<string, unknown> | null> {
    await this.access.requireView(userId, businessId);
    await this.access.assertBranchAccess(userId, businessId, branchId);

    const resolvedVariantId = await this.resolveVariantId(businessId, productId, variantId);
    if (!resolvedVariantId) return null;

    const balance = await this.prisma.stockBalance.findUnique({
      where: { branchId_variantId: { branchId, variantId: resolvedVariantId } },
      include: {
        branch: { select: { id: true, name: true, code: true } },
        variant: { select: VARIANT_SELECT },
      },
    });
    if (!balance || balance.businessId !== businessId) return null;

    const v = toVariantInfo(balance.variant);
    const quarantined = await this.quarantinedQuantities(businessId, [
      { branchId, variantId: resolvedVariantId },
    ]);
    return {
      id: `${businessId}|${branchId}|${v.productId}|${v.id}`,
      balanceId: balance.id,
      businessId,
      branchId,
      branchName: balance.branch.name,
      productId: v.productId,
      variantId: v.id,
      productName: v.productName,
      productSku: v.productSku,
      variantName: v.name,
      variantSku: v.sku,
      categoryId: v.categoryId ?? undefined,
      onHand: num(balance.quantityOnHand),
      reserved: num(balance.quantityReserved),
      inTransit: num(balance.quantityInTransit),
      quarantined: quarantined.get(`${branchId}|${resolvedVariantId}`) ?? 0,
      available: num(balance.quantityOnHand) - num(balance.quantityReserved),
      updatedAt: balance.updatedAt.toISOString(),
    };
  }

  /** Resolves productId (+optional variantId) to a variantId. */
  async resolveVariantId(
    businessId: string,
    productId: string,
    variantId?: string,
  ): Promise<string | null> {
    if (variantId) {
      const v = await this.prisma.productVariant.findFirst({
        where: { businessId, id: variantId, productId },
        select: { id: true },
      });
      return v?.id ?? null;
    }
    const v = await this.prisma.productVariant.findFirst({
      where: {
        businessId,
        productId,
        status: 'ACTIVE',
        archivedAt: null,
        product: { archivedAt: null },
      },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      select: { id: true },
    });
    return v?.id ?? null;
  }

  /** Sum of QUARANTINED batch quantities for the given branch/variant pairs. */
  private async quarantinedQuantities(
    businessId: string,
    keys: { branchId: string; variantId: string }[],
  ): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (keys.length === 0) return result;
    const batches = await this.prisma.inventoryBatch.findMany({
      where: {
        businessId,
        status: 'QUARANTINED',
        OR: keys.map((k) => ({ branchId: k.branchId, variantId: k.variantId })),
      },
      select: { branchId: true, variantId: true, quantityRemaining: true },
    });
    for (const b of batches) {
      const key = `${b.branchId}|${b.variantId}`;
      result.set(key, (result.get(key) ?? 0) + num(b.quantityRemaining));
    }
    return result;
  }

  // -------------------------------------------------------------------------
  // Movements
  // -------------------------------------------------------------------------

  async listMovements(
    userId: string,
    businessId: string,
    query: MovementQueryDto,
  ): Promise<PageDto<Record<string, unknown>>> {
    await this.access.requireView(userId, businessId);
    const accessible = await this.access.accessibleBranchIds(userId, businessId);
    if (accessible.length === 0) {
      return { items: [], total: 0, page: query.page ?? 1, pageSize: query.pageSize ?? 20 };
    }
    const branchId = await this.scopeBranch(userId, businessId, query.branchId, accessible);

    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 20, 100);

    const variantFilter: Prisma.ProductVariantWhereInput = {};
    if (query.productId) variantFilter.productId = query.productId;
    if (query.q) {
      variantFilter.OR = [
        { name: { contains: query.q, mode: 'insensitive' } },
        { sku: { contains: query.q, mode: 'insensitive' } },
        { product: { name: { contains: query.q, mode: 'insensitive' } } },
      ];
    }

    const where: Prisma.StockMovementWhereInput = {
      businessId,
      ...(branchId ? { branchId } : accessible.length ? { branchId: { in: accessible } } : {}),
      ...(query.variantId ? { variantId: query.variantId } : {}),
      ...(Object.keys(variantFilter).length ? { variant: variantFilter } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.from || query.to
        ? {
            occurredAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.stockMovement.findMany({
        where,
        include: {
          branch: { select: { id: true, name: true } },
          variant: { select: VARIANT_SELECT },
          actorMembership: {
            select: { user: { select: { firstName: true, lastName: true } } },
          },
        },
        orderBy: { occurredAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.stockMovement.count({ where }),
    ]);

    return {
      items: rows.map((m) => {
        const v = toVariantInfo(m.variant);
        return {
          id: m.id,
          businessId,
          branchId: m.branchId,
          branchName: m.branch.name,
          productId: v.productId,
          variantId: v.id,
          productName: v.productName,
          productSku: v.productSku,
          variantName: v.name,
          variantSku: v.sku,
          type: m.type,
          quantityDelta: num(m.quantityDelta),
          unitCost: m.unitCost === null ? null : num(m.unitCost),
          totalCost: m.totalCost === null ? null : num(m.totalCost),
          currency: m.currency,
          referenceType: m.referenceType,
          referenceId: m.referenceId,
          reason: m.reason,
          sourceKey: m.sourceKey,
          batchId: m.batchId,
          performedBy: m.actorMembership ? userName(m.actorMembership.user) : null,
          actorMembershipId: m.actorMembershipId,
          occurredAt: m.occurredAt.toISOString(),
          recordedAt: m.recordedAt.toISOString(),
        };
      }),
      total,
      page,
      pageSize,
    };
  }

  // -------------------------------------------------------------------------
  // Receipts (manual stock receiving)
  // -------------------------------------------------------------------------

  async createReceipt(
    userId: string,
    businessId: string,
    branchId: string,
    dto: CreateReceiptDto,
  ): Promise<Record<string, unknown>> {
    const access = await this.access.requirePhysical(userId, businessId);
    await this.access.assertBranchAccess(userId, businessId, branchId);
    const currency = await this.businessCurrency(businessId);

    const replay = await this.idem.replay<Record<string, unknown>>(businessId, dto.idempotencyKey, {
      branchId,
      ...dto,
    });
    if (replay) return replay;

    const result = await this.prisma.$transaction(async (tx) => {
      await this.idem.begin(tx, businessId, dto.idempotencyKey, { branchId, ...dto });

      const receiptId = randomUUID();
      const occurredAt = new Date();
      const year = occurredAt.getFullYear();

      // Auto-generate reference if not provided: REC-YYYY-000001
      const reference =
        dto.reference ??
        `REC-${year}-${String(
          (await tx.stockMovement.count({
            where: {
              businessId,
              type: 'RECEIPT',
              occurredAt: { gte: new Date(`${year}-01-01T00:00:00Z`) },
            },
          })) + 1,
        ).padStart(6, '0')}`;

      const variants = await this.validateVariants(
        tx,
        businessId,
        dto.lines.map((l) => l.variantId),
      );

      // Build reason from all available fields
      const reasonParts = [
        reference,
        dto.reason,
        dto.supplierReference,
        dto.reason === 'other' ? dto.otherExplanation : null,
        dto.notes,
      ].filter(Boolean);
      const reason = reasonParts.join(' | ') || null;
      const results: Record<string, unknown>[] = [];

      for (const line of dto.lines) {
        const info = variants.get(line.variantId);
        if (!info) throw new BadRequestException('Unknown variant');
        if (!(line.quantity > 0)) {
          throw new BadRequestException('Receipt quantities must be positive');
        }
        if (line.locationId) {
          await this.assertLocation(tx, businessId, branchId, line.locationId);
        }

        let batchId: string | null = null;
        if (line.batchNumber) {
          batchId = await this.upsertBatch(tx, {
            businessId,
            branchId,
            variantId: line.variantId,
            batchNumber: line.batchNumber,
            expiryDate: line.expiryDate ? new Date(line.expiryDate) : null,
            unitCost: line.unitCost ?? null,
            currency,
            quantity: line.quantity,
            locationId: line.locationId ?? null,
          });
        } else if (line.locationId || line.expiryDate) {
          // Location/expiry without a batch number still gets a generated lot
          // so expiry tracking and quarantine keep working.
          batchId = await this.upsertBatch(tx, {
            businessId,
            branchId,
            variantId: line.variantId,
            batchNumber: `RCV-${receiptId.slice(0, 8)}-${results.length + 1}`,
            expiryDate: line.expiryDate ? new Date(line.expiryDate) : null,
            unitCost: line.unitCost ?? null,
            currency,
            quantity: line.quantity,
            locationId: line.locationId ?? null,
          });
        }

        const applied = await this.ledger.applyDelta(tx, {
          businessId,
          branchId,
          variantId: line.variantId,
          delta: line.quantity,
          type: 'RECEIPT',
          referenceType: 'MANUAL_RECEIPT',
          referenceId: receiptId,
          reason,
          unitCost: line.unitCost ?? null,
          totalCost: line.unitCost !== undefined ? dec(line.unitCost).times(line.quantity) : null,
          currency,
          sourceKey: dto.idempotencyKey
            ? `receipt:${dto.idempotencyKey}:${line.variantId}:${batchId ?? '-'}`
            : null,
          batchId,
          actorMembershipId: access.membershipId,
          occurredAt,
        });

        results.push({
          variantId: line.variantId,
          productId: info.productId,
          quantity: line.quantity,
          acceptedQuantity: line.quantity,
          rejectedQuantity: 0,
          unitCost: line.unitCost ?? null,
          batchId,
          batchNumber: line.batchNumber ?? null,
          expiryDate: line.expiryDate ?? null,
          movementId: applied.movementId,
          onHandAfter: num(applied.onHandAfter),
        });
      }

      const response = {
        id: receiptId,
        businessId,
        branchId,
        status: 'completed',
        reference,
        reason: dto.reason ?? null,
        supplierReference: dto.supplierReference ?? null,
        notes: dto.notes ?? null,
        currency,
        createdBy: userId,
        createdAt: occurredAt.toISOString(),
        lines: results,
      };
      await this.idem.complete(tx, businessId, dto.idempotencyKey, response);
      return response;
    });

    // Check for low-stock after the transaction commits — fire-and-forget
    void this.checkLowStockAfterChange(
      businessId,
      branchId,
      dto.lines.map((l) => l.variantId),
    );

    return result;
  }

  /** Finds or creates the batch lot for a receipt line. */
  private async upsertBatch(
    tx: Tx,
    input: {
      businessId: string;
      branchId: string;
      variantId: string;
      batchNumber: string;
      expiryDate: Date | null;
      unitCost: number | null;
      currency: string;
      quantity: number;
      locationId: string | null;
    },
  ): Promise<string> {
    const existing = await tx.inventoryBatch.findUnique({
      where: {
        branchId_variantId_batchNumber: {
          branchId: input.branchId,
          variantId: input.variantId,
          batchNumber: input.batchNumber,
        },
      },
      select: { id: true },
    });
    if (existing) {
      // Same lot received again — top up RECEIVED only; quantityRemaining is
      // incremented by StockLedgerService.applyDelta so it is never doubled.
      await tx.inventoryBatch.update({
        where: { businessId_id: { businessId: input.businessId, id: existing.id } },
        data: {
          quantityReceived: { increment: input.quantity },
          ...(input.expiryDate ? { expiryDate: input.expiryDate } : {}),
        },
      });
      return existing.id;
    }
    const batch = await tx.inventoryBatch.create({
      data: {
        businessId: input.businessId,
        branchId: input.branchId,
        variantId: input.variantId,
        batchNumber: input.batchNumber,
        expiryDate: input.expiryDate,
        receivedAt: new Date(),
        unitCost: input.unitCost ?? 0,
        currency: input.currency,
        quantityReceived: input.quantity,
        quantityRemaining: 0,
        status: 'ACTIVE',
        locationId: input.locationId,
      },
      select: { id: true },
    });
    return batch.id;
  }

  private async assertLocation(
    tx: Tx,
    businessId: string,
    branchId: string,
    locationId: string,
  ): Promise<void> {
    const loc = await tx.stockLocation.findFirst({
      where: { businessId, branchId, id: locationId, archivedAt: null },
      select: { id: true },
    });
    if (!loc) throw new BadRequestException('Stock location is invalid for this branch');
  }

  // -------------------------------------------------------------------------
  // Adjustments
  // -------------------------------------------------------------------------

  async createAdjustment(
    userId: string,
    businessId: string,
    branchId: string,
    dto: CreateAdjustmentDto,
  ): Promise<Record<string, unknown>> {
    const access = await this.access.requirePhysical(userId, businessId);
    await this.access.assertBranchAccess(userId, businessId, branchId);
    const currency = await this.businessCurrency(businessId);

    const replay = await this.idem.replay<Record<string, unknown>>(businessId, dto.idempotencyKey, {
      branchId,
      ...dto,
    });
    if (replay) return replay;

    for (const line of dto.lines) {
      if (!Number.isFinite(line.quantityDelta) || line.quantityDelta === 0) {
        throw new BadRequestException('Adjustment quantities must be non-zero');
      }
      if (!line.reasonText?.trim()) {
        throw new BadRequestException('Every adjustment line requires a reason');
      }
    }

    const result = await this.prisma.$transaction(async (tx) => {
      await this.idem.begin(tx, businessId, dto.idempotencyKey, { branchId, ...dto });

      const variants = await this.validateVariants(
        tx,
        businessId,
        dto.lines.map((l) => l.variantId),
      );
      const number = await this.nextDocumentNumber(tx, businessId, 'ADJ', () =>
        tx.inventoryAdjustment.count({ where: { businessId } }),
      );

      const totalDelta = dto.lines.reduce((s, l) => s + l.quantityDelta, 0);
      const adjustment = await tx.inventoryAdjustment.create({
        data: {
          businessId,
          branchId,
          number,
          type: totalDelta >= 0 ? 'INCREASE' : 'DECREASE',
          reason: dto.lines[0]!.reason,
          currency,
          status: 'APPLIED',
          reasonText: dto.lines[0]!.reasonText,
          stocktakeSessionId: dto.stocktakeSessionId ?? null,
          requestedByUserId: await this.userIdFor(tx, businessId, access.membershipId),
          approvedByUserId: null,
          approvedAt: new Date(),
          appliedAt: new Date(),
        },
        select: { id: true },
      });

      const occurredAt = new Date();
      const lineResults: Record<string, unknown>[] = [];

      for (const line of dto.lines) {
        const info = variants.get(line.variantId);
        if (!info) throw new BadRequestException('Unknown variant');
        if (line.batchId) {
          await this.ledger.lockBatch(tx, businessId, branchId, line.variantId, line.batchId);
        }
        const applied = await this.ledger.applyDelta(tx, {
          businessId,
          branchId,
          variantId: line.variantId,
          delta: line.quantityDelta,
          type: 'ADJUSTMENT',
          referenceType: 'INVENTORY_ADJUSTMENT',
          referenceId: adjustment.id,
          reason: line.reasonText,
          unitCost: line.unitCost ?? null,
          currency,
          sourceKey: dto.idempotencyKey
            ? `adjust:${dto.idempotencyKey}:${line.variantId}:${line.batchId ?? '-'}`
            : null,
          batchId: line.batchId ?? null,
          actorMembershipId: access.membershipId,
          occurredAt,
        });
        await tx.inventoryAdjustmentLine.create({
          data: {
            businessId,
            branchId,
            adjustmentId: adjustment.id,
            variantId: line.variantId,
            batchId: line.batchId ?? null,
            quantityDelta: line.quantityDelta,
            unitCost: line.unitCost ?? null,
            notes: line.notes ?? null,
          },
        });
        lineResults.push({
          variantId: line.variantId,
          productId: info.productId,
          quantityDelta: line.quantityDelta,
          reason: line.reason,
          reasonText: line.reasonText,
          batchId: line.batchId ?? null,
          movementId: applied.movementId,
          onHandAfter: num(applied.onHandAfter),
        });
      }

      const response = {
        id: adjustment.id,
        businessId,
        branchId,
        number,
        type: totalDelta >= 0 ? 'INCREASE' : 'DECREASE',
        reason: dto.lines[0]!.reason,
        status: 'APPLIED',
        reasonText: dto.lines[0]!.reasonText,
        stocktakeSessionId: dto.stocktakeSessionId ?? null,
        appliedAt: occurredAt.toISOString(),
        lines: lineResults,
      };
      await this.idem.complete(tx, businessId, dto.idempotencyKey, response);
      return response;
    });

    // Check for low-stock after the transaction commits — fire-and-forget
    void this.checkLowStockAfterChange(
      businessId,
      branchId,
      dto.lines.map((l) => l.variantId),
    );

    return result;
  }

  private async userIdFor(
    tx: Tx,
    businessId: string,
    membershipId: string,
  ): Promise<string | null> {
    const m = await tx.membership.findUnique({
      where: { businessId_id: { businessId, id: membershipId } },
      select: { userId: true },
    });
    return m?.userId ?? null;
  }

  /**
   * After a stock change, check if any affected variants have dropped to or
   * below their min-stock threshold and fire an in-app + email notification
   * to all business managers. Uses the same logic as getSummary().
   * Fire-and-forget: never throws so it never affects the calling operation.
   */
  private async checkLowStockAfterChange(
    businessId: string,
    branchId: string,
    variantIds: string[],
  ): Promise<void> {
    try {
      const uniqueVariantIds = [...new Set(variantIds)];
      const [balances, minSettings] = await Promise.all([
        this.prisma.stockBalance.findMany({
          where: { businessId, branchId, variantId: { in: uniqueVariantIds } },
          include: {
            variant: { select: VARIANT_SELECT },
          },
        }),
        this.prisma.minStockSetting.findMany({
          where: { businessId, branchId, variantId: { in: uniqueVariantIds } },
          select: { variantId: true, minQuantity: true },
        }),
      ]);

      const minMap = new Map(minSettings.map((m) => [m.variantId, Number(m.minQuantity)]));

      for (const b of balances) {
        const onHand = Number(b.quantityOnHand);
        const reserved = Number(b.quantityReserved);
        const available = onHand - reserved;
        const min = minMap.get(b.variantId);
        if (min === undefined) continue;

        if (available <= 0) {
          const v = toVariantInfo(b.variant as VariantRow);
          await this.notifications.notifyBusinessManagers(businessId, {
            branchId,
            category: 'low_stock',
            title: 'Product out of stock',
            body: `${v.productName}${v.name !== v.productName ? ` (${v.name})` : ''} is now out of stock at this branch.`,
            severity: 'WARNING' as const,
            entityType: 'ProductVariant',
            entityId: b.variantId,
            dedupeKey: `low_stock.oos:${businessId}:${branchId}:${b.variantId}:${new Date().toISOString().slice(0, 10)}`,
          });
        } else if (onHand <= min) {
          const v = toVariantInfo(b.variant as VariantRow);
          await this.notifications.notifyBusinessManagers(businessId, {
            branchId,
            category: 'low_stock',
            title: 'Low stock alert',
            body: `${v.productName}${v.name !== v.productName ? ` (${v.name})` : ''} has only ${available} unit${available !== 1 ? 's' : ''} available — below the minimum of ${min}.`,
            severity: 'WARNING' as const,
            entityType: 'ProductVariant',
            entityId: b.variantId,
            dedupeKey: `low_stock.low:${businessId}:${branchId}:${b.variantId}:${new Date().toISOString().slice(0, 10)}`,
          });
        }
      }
    } catch (err) {
      this.logger.warn(
        `Low-stock notification check failed for business ${businessId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Generates a per-business unique document number. The count-based prefix
   * is only cosmetic — a random suffix guarantees uniqueness under
   * concurrent transactions (the (businessId, number) unique index is the
   * backstop, but a collision would roll back the whole stock operation).
   */
  async nextDocumentNumber(
    _tx: Tx,
    _businessId: string,
    prefix: string,
    _count: () => Promise<number>,
  ): Promise<string> {
    const n = await _count();
    return `${prefix}-${String(n + 1).padStart(5, '0')}-${randomUUID()
      .replace(/-/g, '')
      .slice(0, 6)
      .toUpperCase()}`;
  }

  // -------------------------------------------------------------------------
  // Batches / expiry / quarantine
  // -------------------------------------------------------------------------

  async listBatches(
    userId: string,
    businessId: string,
    query: BatchQueryDto,
  ): Promise<PageDto<Record<string, unknown>>> {
    await this.access.requireView(userId, businessId);
    const accessible = await this.access.accessibleBranchIds(userId, businessId);
    if (accessible.length === 0) {
      return { items: [], total: 0, page: query.page ?? 1, pageSize: query.pageSize ?? 20 };
    }
    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 20, 100);

    const where: Prisma.InventoryBatchWhereInput = {
      businessId,
      ...(query.branchId
        ? { branchId: query.branchId }
        : accessible.length
          ? { branchId: { in: accessible } }
          : {}),
      ...(query.variantId ? { variantId: query.variantId } : {}),
      ...(query.status ? { status: query.status } : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.inventoryBatch.findMany({
        where,
        include: {
          branch: { select: { id: true, name: true } },
          variant: { select: VARIANT_SELECT },
          location: { select: { id: true, code: true, name: true, type: true } },
        },
        orderBy: [{ expiryDate: 'asc' }, { batchNumber: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.inventoryBatch.count({ where }),
    ]);

    return {
      items: rows.map((b) => this.batchToDto(b)),
      total,
      page,
      pageSize,
    };
  }

  private batchToDto(b: {
    id: string;
    businessId: string;
    branchId: string;
    variantId: string;
    batchNumber: string;
    expiryDate: Date | null;
    receivedAt: Date | null;
    unitCost: Prisma.Decimal;
    currency: string;
    quantityReceived: Prisma.Decimal;
    quantityRemaining: Prisma.Decimal;
    status: string;
    createdAt: Date;
    branch: { id: string; name: string };
    variant: VariantRow;
    location: { id: string; code: string; name: string; type: string } | null;
  }): Record<string, unknown> {
    const v = toVariantInfo(b.variant);
    return {
      id: b.id,
      businessId: b.businessId,
      branchId: b.branchId,
      branchName: b.branch.name,
      variantId: b.variantId,
      productId: v.productId,
      productName: v.productName,
      productSku: v.productSku,
      variantName: v.name,
      variantSku: v.sku,
      batchNumber: b.batchNumber,
      expiryDate: b.expiryDate ? b.expiryDate.toISOString().slice(0, 10) : null,
      receivedAt: b.receivedAt?.toISOString() ?? null,
      unitCost: num(b.unitCost),
      currency: b.currency,
      quantityReceived: num(b.quantityReceived),
      quantityRemaining: num(b.quantityRemaining),
      status: b.status,
      locationId: b.location?.id ?? null,
      locationName: b.location?.name ?? null,
      locationType: b.location?.type ?? null,
      createdAt: b.createdAt.toISOString(),
    };
  }

  /**
   * Expiry tracking: batches carrying an expiry date that are still live
   * (ACTIVE / QUARANTINED / EXPIRED), soonest first.
   */
  async listExpiry(
    userId: string,
    businessId: string,
    query: ExpiryQueryDto,
  ): Promise<Record<string, unknown>[]> {
    await this.access.requireView(userId, businessId);
    const accessible = await this.access.accessibleBranchIds(userId, businessId);
    if (accessible.length === 0) return [];
    if (query.branchId) {
      await this.access.assertBranchAccess(userId, businessId, query.branchId);
    }
    const withinDays = query.withinDays ?? 90;
    const horizon = new Date(Date.now() + withinDays * 24 * 60 * 60 * 1000);

    const rows = await this.prisma.inventoryBatch.findMany({
      where: {
        businessId,
        expiryDate: { not: null, lte: horizon },
        status: { in: ['ACTIVE', 'QUARANTINED', 'EXPIRED'] },
        quantityRemaining: { gt: 0 },
        ...(query.branchId
          ? { branchId: query.branchId }
          : accessible.length
            ? { branchId: { in: accessible } }
            : {}),
      },
      include: {
        branch: { select: { id: true, name: true } },
        variant: { select: VARIANT_SELECT },
      },
      orderBy: { expiryDate: 'asc' },
      take: 500,
    });
    return rows.map((b) => this.batchToDto({ ...b, location: null }));
  }

  /** Quarantine a batch: flag it and move it to the branch QUARANTINE location when one exists. */
  async quarantineBatch(
    userId: string,
    businessId: string,
    branchId: string,
    batchId: string,
    dto: QuarantineBatchDto,
  ): Promise<Record<string, unknown>> {
    const access = await this.access.requirePhysical(userId, businessId);
    await this.access.assertBranchAccess(userId, businessId, branchId);

    return this.prisma.$transaction(async (tx) => {
      const batch = await tx.inventoryBatch.findFirst({
        where: { businessId, branchId, id: batchId },
        select: { id: true, variantId: true, status: true, quantityRemaining: true },
      });
      if (!batch) throw new NotFoundException('Batch not found');
      if (batch.status === 'QUARANTINED') {
        throw new BadRequestException('Batch is already quarantined');
      }
      if (batch.status === 'DEPLETED' || batch.status === 'DISPOSED') {
        throw new BadRequestException(`Cannot quarantine a ${batch.status.toLowerCase()} batch`);
      }

      const quarantineLocation = await tx.stockLocation.findFirst({
        where: { businessId, branchId, type: 'QUARANTINE', archivedAt: null },
        select: { id: true },
      });

      const reason = dto.reason?.trim() || 'Batch quarantined';
      const occurredAt = new Date();
      await tx.inventoryBatch.update({
        where: { businessId_id: { businessId, id: batch.id } },
        data: {
          status: 'QUARANTINED',
          ...(quarantineLocation ? { locationId: quarantineLocation.id } : {}),
        },
      });

      // Zero-delta movement keeps the quarantine decision on the audit ledger
      // without changing on-hand quantities.
      await this.ledger.applyDelta(tx, {
        businessId,
        branchId,
        variantId: batch.variantId,
        delta: 0,
        type: 'ADJUSTMENT',
        referenceType: 'BATCH_QUARANTINE',
        referenceId: batch.id,
        reason,
        actorMembershipId: access.membershipId,
        occurredAt,
      });

      const updated = await tx.inventoryBatch.findUniqueOrThrow({
        where: { businessId_id: { businessId, id: batch.id } },
        include: {
          branch: { select: { id: true, name: true } },
          variant: { select: VARIANT_SELECT },
          location: { select: { id: true, code: true, name: true, type: true } },
        },
      });
      return this.batchToDto(updated);
    });
  }

  /** Release a quarantined batch back to ACTIVE. */
  async releaseBatch(
    userId: string,
    businessId: string,
    branchId: string,
    batchId: string,
    dto: QuarantineBatchDto,
  ): Promise<Record<string, unknown>> {
    const access = await this.access.requirePhysical(userId, businessId);
    await this.access.assertBranchAccess(userId, businessId, branchId);

    return this.prisma.$transaction(async (tx) => {
      const batch = await tx.inventoryBatch.findFirst({
        where: { businessId, branchId, id: batchId },
        select: { id: true, variantId: true, status: true },
      });
      if (!batch) throw new NotFoundException('Batch not found');
      if (batch.status !== 'QUARANTINED') {
        throw new BadRequestException('Only quarantined batches can be released');
      }

      const sellableLocation = await tx.stockLocation.findFirst({
        where: { businessId, branchId, type: 'SELLABLE', archivedAt: null },
        select: { id: true },
      });

      await tx.inventoryBatch.update({
        where: { businessId_id: { businessId, id: batch.id } },
        data: {
          status: 'ACTIVE',
          ...(sellableLocation ? { locationId: sellableLocation.id } : {}),
        },
      });

      await this.ledger.applyDelta(tx, {
        businessId,
        branchId,
        variantId: batch.variantId,
        delta: 0,
        type: 'ADJUSTMENT',
        referenceType: 'BATCH_RELEASE',
        referenceId: batch.id,
        reason: dto.reason?.trim() || 'Batch released from quarantine',
        actorMembershipId: access.membershipId,
      });

      const updated = await tx.inventoryBatch.findUniqueOrThrow({
        where: { businessId_id: { businessId, id: batch.id } },
        include: {
          branch: { select: { id: true, name: true } },
          variant: { select: VARIANT_SELECT },
          location: { select: { id: true, code: true, name: true, type: true } },
        },
      });
      return this.batchToDto(updated);
    });
  }

  // -------------------------------------------------------------------------
  // Receipts listing (read model over RECEIPT movements)
  // -------------------------------------------------------------------------

  async listReceipts(
    userId: string,
    businessId: string,
    branchId?: string,
  ): Promise<Record<string, unknown>[]> {
    await this.access.requireView(userId, businessId);
    const accessible = await this.access.accessibleBranchIds(userId, businessId);
    if (accessible.length === 0) return [];
    const scopedBranch = branchId ?? null;
    if (scopedBranch && !accessible.includes(scopedBranch)) {
      await this.access.assertBranchAccess(userId, businessId, scopedBranch);
    }

    const movements = await this.prisma.stockMovement.findMany({
      where: {
        businessId,
        referenceType: 'MANUAL_RECEIPT',
        ...(scopedBranch ? { branchId: scopedBranch } : {}),
        ...(!scopedBranch && accessible.length ? { branchId: { in: accessible } } : {}),
      },
      include: {
        branch: { select: { id: true, name: true } },
        variant: { select: VARIANT_SELECT },
        batch: { select: { id: true, batchNumber: true, expiryDate: true } },
        actorMembership: { select: { user: { select: { firstName: true, lastName: true } } } },
      },
      orderBy: { occurredAt: 'desc' },
      take: 1000,
    });

    const groups = new Map<string, typeof movements>();
    for (const m of movements) {
      const key = `${m.branchId}|${m.referenceId}`;
      const list = groups.get(key) ?? [];
      list.push(m);
      groups.set(key, list);
    }

    return [...groups.values()].map((lines) => {
      const first = lines[0]!;
      const byVariant = new Map<
        string,
        { qty: number; info: VariantInfo; batch: (typeof lines)[0]['batch'] }
      >();
      for (const m of lines) {
        const v = toVariantInfo(m.variant);
        const cur = byVariant.get(m.variantId) ?? { qty: 0, info: v, batch: m.batch };
        cur.qty += num(m.quantityDelta);
        byVariant.set(m.variantId, cur);
      }
      return {
        id: first.referenceId,
        businessId,
        branchId: first.branchId,
        branchName: first.branch.name,
        status: 'completed',
        reference: null,
        notes: first.reason,
        currency: first.currency,
        createdBy: first.actorMembership ? userName(first.actorMembership.user) : null,
        createdAt: first.occurredAt.toISOString(),
        lines: [...byVariant.values()].map((l) => ({
          variantId: l.info.id,
          productId: l.info.productId,
          productName: l.info.productName,
          productSku: l.info.productSku,
          variantName: l.info.name,
          variantSku: l.info.sku,
          expectedQty: l.qty,
          deliveredQty: l.qty,
          acceptedQty: l.qty,
          rejectedQty: 0,
          batchId: l.batch?.id ?? null,
          batchNumber: l.batch?.batchNumber ?? null,
          expiryDate: l.batch?.expiryDate?.toISOString().slice(0, 10) ?? null,
        })),
      };
    });
  }

  async getReceipt(
    userId: string,
    businessId: string,
    receiptId: string,
  ): Promise<Record<string, unknown> | null> {
    const all = await this.listReceipts(userId, businessId);
    return all.find((r) => r.id === receiptId) ?? null;
  }

  // -------------------------------------------------------------------------
  // Summary
  // -------------------------------------------------------------------------

  async getSummary(
    userId: string,
    businessId: string,
    branchId?: string | null,
  ): Promise<Record<string, unknown>> {
    await this.access.requireView(userId, businessId);
    const accessible = await this.access.accessibleBranchIds(userId, businessId);

    const zero = {
      totalItems: 0,
      totalUnits: 0,
      availableUnits: 0,
      quarantinedUnits: 0,
      lowStockItems: 0,
      outOfStockItems: 0,
      quarantinedItems: 0,
      pendingStocktakes: 0,
      pendingTransfers: 0,
      pendingReceiving: 0,
      expiringSoonItems: 0,
    };

    // Resolve the effective branch scope once.
    let scopedBranchId: string | null = null;
    let useAccessible = false;
    if (branchId) {
      await this.access.assertBranchAccess(userId, businessId, branchId);
      scopedBranchId = branchId;
    } else if (accessible.length === 0) {
      return zero; // caller may see no branches
    } else {
      useAccessible = true;
    }

    const branchIn: { branchId?: string | { in: string[] } } =
      scopedBranchId !== null
        ? { branchId: scopedBranchId }
        : useAccessible
          ? { branchId: { in: accessible } }
          : {};
    const transferBranch =
      scopedBranchId !== null
        ? { OR: [{ fromBranchId: scopedBranchId }, { toBranchId: scopedBranchId }] }
        : useAccessible
          ? { OR: [{ fromBranchId: { in: accessible } }, { toBranchId: { in: accessible } }] }
          : {};

    const balanceWhere: Prisma.StockBalanceWhereInput = { businessId, ...branchIn };
    const batchWhere: Prisma.InventoryBatchWhereInput = { businessId, ...branchIn };

    const [balances, batches, minSettings, stocktakes, transfers] = await Promise.all([
      this.prisma.stockBalance.findMany({
        where: balanceWhere,
        select: {
          quantityOnHand: true,
          quantityReserved: true,
          variantId: true,
          branchId: true,
        },
      }),
      this.prisma.inventoryBatch.findMany({
        where: {
          ...batchWhere,
          expiryDate: { not: null, lte: new Date(Date.now() + 30 * 86400000) },
          status: { in: ['ACTIVE', 'QUARANTINED', 'EXPIRED'] },
          quantityRemaining: { gt: 0 },
        },
        select: { variantId: true, quantityRemaining: true },
      }),
      this.prisma.minStockSetting.findMany({
        where: { businessId, ...branchIn },
        select: { variantId: true, branchId: true, minQuantity: true },
      }),
      this.prisma.stocktakeSession.count({
        where: {
          businessId,
          status: { in: ['DRAFT', 'IN_PROGRESS'] },
          ...branchIn,
        },
      }),
      this.prisma.stockTransfer.count({
        where: {
          businessId,
          status: { in: ['DRAFT', 'APPROVED', 'IN_TRANSIT', 'PARTIALLY_RECEIVED'] },
          ...transferBranch,
        },
      }),
    ]);

    const minMap = new Map(
      minSettings.map((m) => [`${m.branchId}|${m.variantId}`, num(m.minQuantity)]),
    );
    let totalUnits = 0;
    let availableUnits = 0;
    let lowStockItems = 0;
    let outOfStockItems = 0;
    for (const b of balances) {
      const onHand = num(b.quantityOnHand);
      const reserved = num(b.quantityReserved);
      const available = onHand - reserved;
      totalUnits += onHand;
      availableUnits += available;
      if (available <= 0) outOfStockItems += 1;
      else {
        const min = minMap.get(`${b.branchId}|${b.variantId}`);
        if (min !== undefined && onHand <= min) lowStockItems += 1;
      }
    }

    const quarantinedBatches = await this.prisma.inventoryBatch.findMany({
      where: {
        ...batchWhere,
        status: 'QUARANTINED',
      },
      select: { quantityRemaining: true },
    });
    const quarantinedUnits = quarantinedBatches.reduce((s, b) => s + num(b.quantityRemaining), 0);
    const expiringSoonItems = batches.length;

    return {
      totalItems: balances.length,
      totalUnits,
      availableUnits,
      quarantinedUnits,
      lowStockItems,
      outOfStockItems,
      quarantinedItems: quarantinedBatches.length,
      pendingStocktakes: stocktakes,
      pendingTransfers: transfers,
      pendingReceiving: 0, // receipts post stock immediately — nothing pending
      expiringSoonItems,
    };
  }
}
