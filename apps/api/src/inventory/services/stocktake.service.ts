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
import type { CreateStocktakeDto, SubmitStocktakeCountsDto } from '../dto/inventory.dto';

type Tx = Prisma.TransactionClient;

const num = (v: Prisma.Decimal | number | null | undefined) =>
  v === null || v === undefined ? 0 : Number(v);

const SESSION_INCLUDE = {
  branch: { select: { id: true, name: true, code: true } },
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
} as const;

type SessionRow = Prisma.StocktakeSessionGetPayload<{ include: typeof SESSION_INCLUDE }>;

/**
 * Maps the Prisma StocktakeStatus onto the client workflow:
 *  DRAFT → draft, IN_PROGRESS → in_progress (pending_review once every line
 *  is counted), COMPLETED → completed, CANCELLED → cancelled.
 */
function effectiveStatus(s: SessionRow): string {
  if (s.status === 'IN_PROGRESS' && s.lines.every((l) => l.countedQuantity !== null)) {
    return 'pending_review';
  }
  return s.status.toLowerCase();
}

function toDto(s: SessionRow, actorNames?: Map<string, string>) {
  return {
    id: s.id,
    businessId: s.businessId,
    branchId: s.branchId,
    branchName: s.branch.name,
    number: s.number,
    status: effectiveStatus(s),
    dbStatus: s.status,
    scope: 'full' as const,
    notes: s.notes,
    version: s.version,
    createdBy: s.startedByUserId ? (actorNames?.get(s.startedByUserId) ?? s.startedByUserId) : null,
    reviewedBy: s.approvedByUserId
      ? (actorNames?.get(s.approvedByUserId) ?? s.approvedByUserId)
      : null,
    lines: [...s.lines]
      .sort((a, b) => a.variant.product.name.localeCompare(b.variant.product.name))
      .map((l) => ({
        lineId: l.id,
        variantId: l.variantId,
        batchId: l.batchId,
        productId: l.variant.product.id,
        productName: l.variant.product.name,
        productSku: l.variant.product.sku,
        variantName: l.variant.name,
        variantSku: l.variant.sku,
        expectedQty: num(l.systemQuantity),
        countedQty: l.countedQuantity === null ? undefined : num(l.countedQuantity),
        variance: l.countedQuantity === null || l.variance === null ? undefined : num(l.variance),
        note: l.notes ?? undefined,
      })),
    createdAt: s.startedAt.toISOString(),
    startedAt: s.startedAt.toISOString(),
    completedAt: s.completedAt?.toISOString(),
  };
}

/**
 * StocktakeService — session lifecycle:
 *   create (DRAFT + system snapshot) → counts (IN_PROGRESS) → submit
 *   (validation gate, pending_review) → complete/approve (APPLY corrections,
 *   inventory.manage only) → or cancel.
 *
 * Reconciliation posts StockMovement(type=STOCKTAKE) rows and an
 * InventoryAdjustment(COUNT_VARIANCE) audit record per session.
 */
@Injectable()
export class StocktakeService {
  private readonly logger = new Logger(StocktakeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: InventoryAccessService,
    private readonly idem: IdempotencyService,
    private readonly ledger: StockLedgerService,
    private readonly inventory: InventoryService,
  ) {}

  private async mustGet(userId: string, businessId: string, stocktakeId: string) {
    await this.access.requireView(userId, businessId);
    const session = await this.prisma.stocktakeSession.findFirst({
      where: { businessId, id: stocktakeId },
      include: SESSION_INCLUDE,
    });
    if (!session) throw new NotFoundException('Stocktake not found');
    return session;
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

  async list(userId: string, businessId: string, branchId?: string) {
    await this.access.requireView(userId, businessId);
    const accessible = await this.access.accessibleBranchIds(userId, businessId);
    if (accessible.length === 0) return [];
    if (branchId) await this.access.assertBranchAccess(userId, businessId, branchId);

    const rows = await this.prisma.stocktakeSession.findMany({
      where: {
        businessId,
        ...(branchId ? { branchId } : { branchId: { in: accessible } }),
      },
      include: SESSION_INCLUDE,
      orderBy: { startedAt: 'desc' },
      take: 200,
    });
    const names = await this.actorNames(
      rows.flatMap((r) => [r.startedByUserId, r.approvedByUserId]),
    );
    return rows.map((r) => toDto(r, names));
  }

  async get(userId: string, businessId: string, stocktakeId: string) {
    const session = await this.mustGet(userId, businessId, stocktakeId);
    const names = await this.actorNames([session.startedByUserId, session.approvedByUserId]);
    return toDto(session, names);
  }

  async create(
    userId: string,
    businessId: string,
    branchId: string,
    dto: CreateStocktakeDto,
  ): Promise<Record<string, unknown>> {
    const access = await this.access.requirePhysical(userId, businessId);
    await this.access.assertBranchAccess(userId, businessId, branchId);

    const replay = await this.idem.replay<Record<string, unknown>>(businessId, dto.idempotencyKey, {
      branchId,
      ...dto,
    });
    if (replay) return replay;

    return this.prisma.$transaction(async (tx) => {
      await this.idem.begin(tx, businessId, dto.idempotencyKey, { branchId, ...dto });

      // Snapshot every stocked variant at the branch (or the requested subset).
      const balances = await tx.stockBalance.findMany({
        where: {
          businessId,
          branchId,
          ...(dto.variantIds?.length ? { variantId: { in: dto.variantIds } } : {}),
        },
        select: { variantId: true, quantityOnHand: true },
      });
      if (balances.length === 0) {
        throw new BadRequestException('No stocked variants to count at this branch');
      }

      const number = await this.inventory.nextDocumentNumber(tx, businessId, 'STK', () =>
        tx.stocktakeSession.count({ where: { businessId } }),
      );

      const session = await tx.stocktakeSession.create({
        data: {
          businessId,
          branchId,
          number,
          status: 'DRAFT',
          startedByUserId: await this.userId(tx, businessId, access.membershipId),
          notes: dto.notes ?? null,
          lines: {
            create: balances.map((b) => ({
              variantId: b.variantId,
              systemQuantity: b.quantityOnHand,
            })),
          },
        },
        select: { id: true },
      });

      const row = await tx.stocktakeSession.findFirstOrThrow({
        where: { businessId, id: session.id },
        include: SESSION_INCLUDE,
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

  private async mustGetForUpdate(tx: Tx, businessId: string, stocktakeId: string) {
    const session = await tx.stocktakeSession.findFirst({
      where: { businessId, id: stocktakeId },
      include: { lines: true },
    });
    if (!session) throw new NotFoundException('Stocktake not found');
    return session;
  }

  async submitCounts(
    userId: string,
    businessId: string,
    stocktakeId: string,
    dto: SubmitStocktakeCountsDto,
  ): Promise<Record<string, unknown>> {
    await this.access.requirePhysical(userId, businessId);
    const session = await this.mustGet(userId, businessId, stocktakeId);
    await this.access.assertBranchAccess(userId, businessId, session.branchId);
    if (!['DRAFT', 'IN_PROGRESS'].includes(session.status)) {
      throw new ConflictException('Counts can only be entered before review');
    }

    for (const c of dto.counts) {
      if (!Number.isFinite(c.countedQuantity) || c.countedQuantity < 0) {
        throw new BadRequestException('Counted quantities must be non-negative');
      }
    }

    const byVariant = new Map(dto.counts.map((c) => [c.variantId, c]));
    const countedAt = new Date();
    const countedBy = await this.userId(
      this.prisma,
      businessId,
      (await this.access.permissionsFor(userId, businessId)).membershipId,
    );

    await this.prisma.$transaction(async (tx) => {
      for (const line of session.lines) {
        const count = byVariant.get(line.variantId);
        if (!count) continue;
        await tx.stocktakeLine.update({
          where: { businessId_id: { businessId, id: line.id } },
          data: {
            countedQuantity: count.countedQuantity,
            variance: new Prisma.Decimal(count.countedQuantity).minus(line.systemQuantity),
            countedByUserId: countedBy,
            countedAt,
            notes: count.notes ?? null,
          },
        });
      }
      if (session.status === 'DRAFT') {
        await tx.stocktakeSession.update({
          where: { businessId_id: { businessId, id: session.id } },
          data: { status: 'IN_PROGRESS', version: { increment: 1 } },
        });
      }
    });

    return this.get(userId, businessId, stocktakeId);
  }

  /** Validation gate: every line must have a count before approval. */
  async submit(userId: string, businessId: string, stocktakeId: string) {
    await this.access.requirePhysical(userId, businessId);
    const session = await this.mustGet(userId, businessId, stocktakeId);
    await this.access.assertBranchAccess(userId, businessId, session.branchId);
    if (session.status !== 'IN_PROGRESS') {
      throw new ConflictException('Stocktake must be in progress before submission');
    }
    const uncounted = session.lines.filter((l) => l.countedQuantity === null);
    if (uncounted.length > 0) {
      throw new BadRequestException(`${uncounted.length} line(s) still need a physical count`);
    }
    return toDto(session);
  }

  /**
   * Approves and posts the reconciliation. Requires inventory.manage —
   * physical operators count, owners/admins with manage approve.
   */
  async complete(userId: string, businessId: string, stocktakeId: string) {
    const access = await this.access.requireApprove(userId, businessId);

    return this.prisma.$transaction(async (tx) => {
      const session = await tx.stocktakeSession.findFirst({
        where: { businessId, id: stocktakeId },
        include: {
          lines: { include: { variant: { select: { product: { select: { name: true } } } } } },
        },
      });
      if (!session) throw new NotFoundException('Stocktake not found');
      await this.access.assertBranchAccess(userId, businessId, session.branchId);
      if (session.status === 'COMPLETED') {
        throw new ConflictException('Stocktake is already completed');
      }
      if (session.status !== 'IN_PROGRESS') {
        throw new ConflictException('Stocktake must be submitted before approval');
      }
      const uncounted = session.lines.filter((l) => l.countedQuantity === null);
      if (uncounted.length > 0) {
        throw new BadRequestException(`${uncounted.length} line(s) still need a physical count`);
      }

      const occurredAt = new Date();
      const applied: { variantId: string; delta: number; counted: number }[] = [];

      for (const line of session.lines) {
        if (line.countedQuantity === null) continue;
        const result = await this.ledger.applyCountedQuantity(tx, {
          businessId,
          branchId: session.branchId,
          variantId: line.variantId,
          countedQuantity: line.countedQuantity,
          type: 'STOCKTAKE',
          referenceType: 'STOCKTAKE',
          referenceId: session.id,
          reason: `Stocktake ${session.number} reconciliation`,
          actorMembershipId: access.membershipId,
          occurredAt,
        });
        if (result) {
          applied.push({
            variantId: line.variantId,
            delta: num(result.onHandAfter.minus(result.onHandBefore)),
            counted: num(line.countedQuantity),
          });
        }
      }

      // Audit adjustment record tying the session to the posted deltas.
      if (applied.length > 0) {
        const totalDelta = applied.reduce((s, a) => s + a.delta, 0);
        const adjustment = await tx.inventoryAdjustment.create({
          data: {
            businessId,
            branchId: session.branchId,
            number: await this.inventory.nextDocumentNumber(tx, businessId, 'ADJ', () =>
              tx.inventoryAdjustment.count({ where: { businessId } }),
            ),
            type: totalDelta >= 0 ? 'INCREASE' : 'DECREASE',
            reason: 'COUNT_VARIANCE',
            currency: 'ETB',
            status: 'APPLIED',
            reasonText: `Stocktake ${session.number} reconciliation`,
            stocktakeSessionId: session.id,
            requestedByUserId: session.startedByUserId,
            approvedByUserId: await this.userId(tx, businessId, access.membershipId),
            approvedAt: occurredAt,
            appliedAt: occurredAt,
            lines: {
              create: applied.map((a) => ({
                variantId: a.variantId,
                quantityDelta: a.delta,
                notes: `counted ${a.counted}`,
              })),
            },
          },
          select: { id: true },
        });
        void adjustment;
      }

      await tx.stocktakeSession.update({
        where: { businessId_id: { businessId, id: session.id } },
        data: {
          status: 'COMPLETED',
          completedAt: occurredAt,
          approvedByUserId: await this.userId(tx, businessId, access.membershipId),
          version: { increment: 1 },
        },
      });

      const row = await tx.stocktakeSession.findFirstOrThrow({
        where: { businessId, id: session.id },
        include: SESSION_INCLUDE,
      });
      const names = await this.actorNames([row.startedByUserId, row.approvedByUserId]);
      return toDto(row, names);
    });
  }

  async cancel(userId: string, businessId: string, stocktakeId: string) {
    await this.access.requireAny(userId, businessId, ['inventory.manage', 'inventory.physical']);
    const session = await this.mustGet(userId, businessId, stocktakeId);
    await this.access.assertBranchAccess(userId, businessId, session.branchId);
    if (session.status === 'COMPLETED') {
      throw new ConflictException('Completed stocktakes cannot be cancelled');
    }
    if (session.status === 'CANCELLED') {
      throw new ConflictException('Stocktake is already cancelled');
    }
    await this.prisma.stocktakeSession.update({
      where: { businessId_id: { businessId, id: session.id } },
      data: { status: 'CANCELLED', version: { increment: 1 } },
    });
    return this.get(userId, businessId, stocktakeId);
  }
}
