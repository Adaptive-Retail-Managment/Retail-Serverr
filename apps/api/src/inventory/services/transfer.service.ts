import { userName } from '../../common/user-name';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { InventoryAccessService } from './inventory-access.service';
import { IdempotencyService } from './idempotency.service';
import { StockLedgerService } from './stock-ledger.service';
import { InventoryService } from './inventory.service';
import type { CreateTransferDto, ReceiveTransferDto } from '../dto/inventory.dto';

type Tx = Prisma.TransactionClient;

const num = (v: Prisma.Decimal | number | null | undefined) =>
  v === null || v === undefined ? 0 : Number(v);
const dec = (v: number) => new Prisma.Decimal(v);

const TRANSFER_INCLUDE = {
  fromBranch: { select: { id: true, name: true, code: true } },
  toBranch: { select: { id: true, name: true, code: true } },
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
  receipts: {
    include: {
      lines: true,
    },
    orderBy: { receivedAt: 'desc' as const },
    take: 1,
  },
} as const;

type TransferRow = Prisma.StockTransferGetPayload<{ include: typeof TRANSFER_INCLUDE }>;

/** Schema status → client workflow status. */
function toStatus(s: string): string {
  switch (s) {
    case 'DRAFT':
      return 'draft';
    case 'PENDING_APPROVAL':
      return 'requested';
    case 'APPROVED':
      return 'approved';
    case 'IN_TRANSIT':
      return 'in_transit';
    case 'PARTIALLY_RECEIVED':
      return 'in_transit'; // still awaiting goods
    case 'RECEIVED':
      return 'received';
    case 'CANCELLED':
      return 'cancelled';
    default:
      return s.toLowerCase();
  }
}

function toDto(t: TransferRow, actorNames?: Map<string, string>) {
  const lastReceipt = t.receipts[0] ?? null;
  return {
    id: t.id,
    businessId: t.businessId,
    number: t.number,
    fromBranchId: t.fromBranchId,
    fromBranchName: t.fromBranch.name,
    toBranchId: t.toBranchId,
    toBranchName: t.toBranch.name,
    status: toStatus(t.status),
    dbStatus: t.status,
    notes: t.notes,
    requestedBy: t.requestedByUserId
      ? (actorNames?.get(t.requestedByUserId) ?? t.requestedByUserId)
      : null,
    approvedBy: t.approvedByUserId
      ? (actorNames?.get(t.approvedByUserId) ?? t.approvedByUserId)
      : null,
    lines: t.lines.map((l) => ({
      lineId: l.id,
      variantId: l.variantId,
      productId: l.variant.product.id,
      productName: l.variant.product.name,
      productSku: l.variant.product.sku,
      variantName: l.variant.name,
      variantSku: l.variant.sku,
      qty: num(l.requestedQuantity),
      dispatchedQty: num(l.dispatchedQuantity),
      receivedQty: num(l.receivedQuantity),
      acceptedQty: num(l.acceptedQuantity),
      rejectedQty: num(l.rejectedQuantity),
    })),
    createdAt: t.createdAt.toISOString(),
    approvedAt: t.approvedAt?.toISOString(),
    dispatchedAt: t.dispatchedAt?.toISOString(),
    receivedAt: t.receivedAt?.toISOString() ?? lastReceipt?.receivedAt.toISOString(),
  };
}

/**
 * TransferService — branch-to-branch stock transfers.
 *
 * Lifecycle: DRAFT → (approve: inventory.manage) → APPROVED →
 * (dispatch: physical) → IN_TRANSIT → (receive: physical) → RECEIVED /
 * PARTIALLY_RECEIVED. Dispatch decrements source on-hand and increments
 * destination in-transit; receipt converts in-transit to on-hand. Both
 * legs post StockMovement ledger rows inside one transaction per step.
 */
@Injectable()
export class TransferService {
  private readonly logger = new Logger(TransferService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: InventoryAccessService,
    private readonly idem: IdempotencyService,
    private readonly ledger: StockLedgerService,
    private readonly inventory: InventoryService,
  ) {}

  private async mustGet(userId: string, businessId: string, transferId: string) {
    await this.access.requireView(userId, businessId);
    const transfer = await this.prisma.stockTransfer.findFirst({
      where: { businessId, id: transferId },
      include: TRANSFER_INCLUDE,
    });
    if (!transfer) throw new NotFoundException('Transfer not found');
    return transfer;
  }

  private async actorNames(userIds: (string | null)[]): Promise<Map<string, string>> {
    const ids = [...new Set(userIds.filter((u): u is string => !!u))];
    if (ids.length === 0) return new Map();
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, firstName: true, lastName: true },
    });
    return new Map(users.map((u) => [u.id, userName(u)]));
  }

  private async toDtoWithNames(t: TransferRow) {
    const names = await this.actorNames([t.requestedByUserId, t.approvedByUserId]);
    return toDto(t, names);
  }

  async list(userId: string, businessId: string, branchId?: string) {
    await this.access.requireView(userId, businessId);
    const accessible = await this.access.accessibleBranchIds(userId, businessId);
    if (accessible.length === 0) return [];
    if (branchId) await this.access.assertBranchAccess(userId, businessId, branchId);

    const rows = await this.prisma.stockTransfer.findMany({
      where: {
        businessId,
        ...(branchId
          ? { OR: [{ fromBranchId: branchId }, { toBranchId: branchId }] }
          : { OR: [{ fromBranchId: { in: accessible } }, { toBranchId: { in: accessible } }] }),
      },
      include: TRANSFER_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const names = await this.actorNames(
      rows.flatMap((r) => [r.requestedByUserId, r.approvedByUserId]),
    );
    return rows.map((r) => toDto(r, names));
  }

  async get(userId: string, businessId: string, transferId: string) {
    const transfer = await this.mustGet(userId, businessId, transferId);
    return this.toDtoWithNames(transfer);
  }

  async create(
    userId: string,
    businessId: string,
    dto: CreateTransferDto,
  ): Promise<Record<string, unknown>> {
    const access = await this.access.requirePhysical(userId, businessId);

    if (dto.fromBranchId === dto.toBranchId) {
      throw new BadRequestException('Source and destination branches must differ');
    }
    // Both ends must be branches of this business the caller can access.
    await this.access.assertBranchAccess(userId, businessId, dto.fromBranchId);
    await this.access.assertBranchAccess(userId, businessId, dto.toBranchId);

    const replay = await this.idem.replay<Record<string, unknown>>(
      businessId,
      dto.idempotencyKey,
      dto,
    );
    if (replay) return replay;

    return this.prisma.$transaction(async (tx) => {
      await this.idem.begin(tx, businessId, dto.idempotencyKey, dto);

      await this.inventory.validateVariants(
        tx,
        businessId,
        dto.lines.map((l) => l.variantId),
      );
      const number = await this.inventory.nextDocumentNumber(tx, businessId, 'TRF', () =>
        tx.stockTransfer.count({ where: { businessId } }),
      );

      const transfer = await tx.stockTransfer.create({
        data: {
          businessId,
          fromBranchId: dto.fromBranchId,
          toBranchId: dto.toBranchId,
          number,
          status: 'DRAFT',
          requestedByUserId: await this.userId(tx, businessId, access.membershipId),
          notes: dto.notes ?? null,
          lines: {
            create: dto.lines.map((l) => ({
              variantId: l.variantId,
              requestedQuantity: l.quantity,
              notes: l.notes ?? null,
            })),
          },
        },
        select: { id: true },
      });

      const row = await tx.stockTransfer.findFirstOrThrow({
        where: { businessId, id: transfer.id },
        include: TRANSFER_INCLUDE,
      });
      const response = toDto(row);
      await this.idem.complete(tx, businessId, dto.idempotencyKey, response);
      return response;
    });
  }

  private async userId(tx: Tx | PrismaService, businessId: string, membershipId: string) {
    const m = await tx.membership.findUnique({
      where: { businessId_id: { businessId, id: membershipId } },
      select: { userId: true },
    });
    return m?.userId ?? null;
  }

  async approve(userId: string, businessId: string, transferId: string) {
    const access = await this.access.requireApprove(userId, businessId);
    const transfer = await this.mustGet(userId, businessId, transferId);
    await this.access.assertBranchAccess(userId, businessId, transfer.fromBranchId);
    await this.access.assertBranchAccess(userId, businessId, transfer.toBranchId);
    if (transfer.status !== 'DRAFT') {
      throw new ConflictException('Only draft transfers can be approved');
    }
    await this.prisma.stockTransfer.update({
      where: { businessId_id: { businessId, id: transferId } },
      data: {
        status: 'APPROVED',
        approvedByUserId: await this.userId(this.prisma, businessId, access.membershipId),
        approvedAt: new Date(),
        version: { increment: 1 },
      },
    });
    return this.get(userId, businessId, transferId);
  }

  /**
   * Dispatch: decrement source on-hand, increment destination in-transit,
   * post TRANSFER_OUT movements — all in one transaction.
   */
  async dispatch(userId: string, businessId: string, transferId: string) {
    const access = await this.access.requirePhysical(userId, businessId);

    await this.prisma.$transaction(async (tx) => {
      const transfer = await tx.stockTransfer.findFirst({
        where: { businessId, id: transferId },
        include: { lines: true },
      });
      if (!transfer) throw new NotFoundException('Transfer not found');
      await this.access.assertBranchAccess(userId, businessId, transfer.fromBranchId);
      await this.access.assertBranchAccess(userId, businessId, transfer.toBranchId);
      if (transfer.status !== 'APPROVED') {
        throw new ConflictException('Only approved transfers can be dispatched');
      }

      const occurredAt = new Date();
      for (const line of transfer.lines) {
        const qty = line.requestedQuantity;
        // Source: on-hand decreases.
        await this.ledger.applyDelta(tx, {
          businessId,
          branchId: transfer.fromBranchId,
          variantId: line.variantId,
          delta: qty.neg(),
          type: 'TRANSFER_OUT',
          referenceType: 'STOCK_TRANSFER',
          referenceId: transfer.id,
          reason: `Transfer ${transfer.number} dispatch`,
          actorMembershipId: access.membershipId,
          occurredAt,
        });
        // Destination: in-transit increases (no on-hand movement yet).
        await this.ledger.applyDelta(tx, {
          businessId,
          branchId: transfer.toBranchId,
          variantId: line.variantId,
          delta: 0,
          inTransitDelta: qty,
          type: 'TRANSFER_IN',
          referenceType: 'STOCK_TRANSFER',
          referenceId: transfer.id,
          reason: `Transfer ${transfer.number} in transit`,
          actorMembershipId: access.membershipId,
          occurredAt,
        });
        await tx.stockTransferLine.update({
          where: { businessId_id: { businessId, id: line.id } },
          data: { dispatchedQuantity: qty },
        });
      }

      await tx.stockTransfer.update({
        where: { businessId_id: { businessId, id: transferId } },
        data: {
          status: 'IN_TRANSIT',
          dispatchedAt: occurredAt,
          version: { increment: 1 },
        },
      });
    });

    return this.get(userId, businessId, transferId);
  }

  /**
   * Receive (full or partial): creates a TransferReceipt, converts accepted
   * in-transit into destination on-hand, writes TRANSFER_IN movements and
   * LOSS records for rejected quantities.
   */
  async receive(
    userId: string,
    businessId: string,
    transferId: string,
    dto: ReceiveTransferDto,
  ): Promise<Record<string, unknown>> {
    const access = await this.access.requirePhysical(userId, businessId);

    const replay = await this.idem.replay<Record<string, unknown>>(businessId, dto.idempotencyKey, {
      transferId,
      ...dto,
    });
    if (replay) return replay;

    return this.prisma.$transaction(async (tx) => {
      await this.idem.begin(tx, businessId, dto.idempotencyKey, { transferId, ...dto });

      const transfer = await tx.stockTransfer.findFirst({
        where: { businessId, id: transferId },
        include: { lines: true },
      });
      if (!transfer) throw new NotFoundException('Transfer not found');
      await this.access.assertBranchAccess(userId, businessId, transfer.toBranchId);
      if (!['IN_TRANSIT', 'PARTIALLY_RECEIVED'].includes(transfer.status)) {
        throw new ConflictException('Only in-transit transfers can be received');
      }

      const occurredAt = new Date();
      const receiptNumber =
        dto.number ??
        `RCV-${transfer.number}-${String(
          (await tx.transferReceipt.count({ where: { businessId, transferId } })) + 1,
        ).padStart(3, '0')}`;

      const receipt = await tx.transferReceipt.create({
        data: {
          businessId,
          branchId: transfer.toBranchId,
          transferId: transfer.id,
          number: receiptNumber,
          receivedByUserId: await this.userId(tx, businessId, access.membershipId),
          receivedAt: occurredAt,
          notes: dto.notes ?? null,
        },
        select: { id: true },
      });

      // Default: receive all remaining dispatched quantities.
      const inputs = new Map((dto.lines ?? []).map((l) => [l.variantId, l] as const));
      let allReceived = true;

      for (const line of transfer.lines) {
        const remaining = line.dispatchedQuantity.minus(line.receivedQuantity);
        if (remaining.lte(0)) continue;
        const input = inputs.get(line.variantId);
        const receivedQty = dec(input?.quantityReceived ?? num(remaining));
        if (receivedQty.lt(0) || receivedQty.gt(remaining)) {
          throw new BadRequestException(
            `Received quantity for a line must be between 0 and ${num(remaining)}`,
          );
        }
        const acceptedQty = dec(input?.quantityAccepted ?? num(receivedQty));
        const rejectedQty = dec(input?.quantityRejected ?? num(receivedQty.minus(acceptedQty)));
        if (acceptedQty.plus(rejectedQty).minus(receivedQty).abs().gt(0.0001)) {
          throw new BadRequestException('accepted + rejected must equal received');
        }
        if (receivedQty.isZero()) continue;

        // Destination: in-transit decreases by received; on-hand increases by accepted.
        const applied = await this.ledger.applyDelta(tx, {
          businessId,
          branchId: transfer.toBranchId,
          variantId: line.variantId,
          delta: acceptedQty,
          inTransitDelta: receivedQty.neg(),
          type: 'TRANSFER_IN',
          referenceType: 'STOCK_TRANSFER',
          referenceId: transfer.id,
          reason: `Transfer ${transfer.number} receipt ${receiptNumber}`,
          batchId: input?.batchId ?? null,
          actorMembershipId: access.membershipId,
          occurredAt,
        });

        if (rejectedQty.gt(0)) {
          // Rejected goods never enter sellable stock — record the loss for audit.
          const lossNumber = await this.inventory.nextDocumentNumber(tx, businessId, 'LOSS', () =>
            tx.stockLossRecord.count({ where: { businessId } }),
          );
          await tx.stockLossRecord.create({
            data: {
              businessId,
              branchId: transfer.toBranchId,
              number: lossNumber,
              variantId: line.variantId,
              type: 'OTHER',
              quantity: rejectedQty,
              currency: 'ETB',
              reason: `Transfer ${transfer.number} rejected quantity`,
              status: 'RECORDED',
              requestedByUserId: await this.userId(tx, businessId, access.membershipId),
            },
          });
        }

        await tx.transferReceiptLine.create({
          data: {
            businessId,
            branchId: transfer.toBranchId,
            transferId: transfer.id,
            receiptId: receipt.id,
            transferLineId: line.id,
            variantId: line.variantId,
            quantityReceived: receivedQty,
            quantityAccepted: acceptedQty,
            quantityRejected: rejectedQty,
            batchId: input?.batchId ?? null,
            notes: input?.notes ?? null,
          },
        });

        const newReceived = line.receivedQuantity.plus(receivedQty);
        const newAccepted = line.acceptedQuantity.plus(acceptedQty);
        const newRejected = line.rejectedQuantity.plus(rejectedQty);
        await tx.stockTransferLine.update({
          where: { businessId_id: { businessId, id: line.id } },
          data: {
            receivedQuantity: newReceived,
            acceptedQuantity: newAccepted,
            rejectedQuantity: newRejected,
          },
        });
        if (newReceived.lt(line.dispatchedQuantity)) allReceived = false;
        void applied;
      }

      const newStatus = allReceived ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
      await tx.stockTransfer.update({
        where: { businessId_id: { businessId, id: transferId } },
        data: {
          status: newStatus,
          ...(allReceived ? { receivedAt: occurredAt } : {}),
          version: { increment: 1 },
        },
      });

      const row = await tx.stockTransfer.findFirstOrThrow({
        where: { businessId, id: transferId },
        include: TRANSFER_INCLUDE,
      });
      const response = toDto(row);
      await this.idem.complete(tx, businessId, dto.idempotencyKey, response);
      return response;
    });
  }

  async cancel(userId: string, businessId: string, transferId: string) {
    await this.access.requireAny(userId, businessId, ['inventory.manage', 'inventory.physical']);
    const transfer = await this.mustGet(userId, businessId, transferId);
    await this.access.assertBranchAccess(userId, businessId, transfer.fromBranchId);
    if (!['DRAFT', 'APPROVED'].includes(transfer.status)) {
      throw new ConflictException(
        'Only draft or approved transfers can be cancelled — in-transit stock must be received first',
      );
    }
    await this.prisma.stockTransfer.update({
      where: { businessId_id: { businessId, id: transferId } },
      data: { status: 'CANCELLED', version: { increment: 1 } },
    });
    return this.get(userId, businessId, transferId);
  }
}
