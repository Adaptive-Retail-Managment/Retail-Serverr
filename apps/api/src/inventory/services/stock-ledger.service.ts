import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, StockMovementType } from '@prisma/client';
import { randomUUID } from 'crypto';

type Tx = Prisma.TransactionClient;

export interface LockedBalance {
  id: string;
  quantityOnHand: Prisma.Decimal;
  quantityReserved: Prisma.Decimal;
  quantityInTransit: Prisma.Decimal;
  averageUnitCost: Prisma.Decimal | null;
  version: number;
}

export interface ApplyDeltaInput {
  businessId: string;
  branchId: string;
  variantId: string;
  /** Signed change to quantityOnHand. */
  delta: Prisma.Decimal | number | string;
  /** Optional signed change to quantityInTransit (transfers). */
  inTransitDelta?: Prisma.Decimal | number | string;
  type: StockMovementType;
  referenceType: string;
  referenceId: string;
  reason?: string | null;
  unitCost?: Prisma.Decimal | number | null;
  totalCost?: Prisma.Decimal | number | null;
  currency?: string;
  sourceKey?: string | null;
  batchId?: string | null;
  actorMembershipId?: string | null;
  occurredAt?: Date;
}

export interface ApplyDeltaResult {
  balanceId: string;
  onHandBefore: Prisma.Decimal;
  onHandAfter: Prisma.Decimal;
  inTransitBefore: Prisma.Decimal;
  inTransitAfter: Prisma.Decimal;
  movementId: string;
  /** Weighted-average unit cost after this movement (null when unknown). */
  averageUnitCost: Prisma.Decimal | null;
}

const dec = (v: Prisma.Decimal | number | string) => new Prisma.Decimal(v);

/**
 * StockLedgerService — the single write path for stock mutations.
 *
 * Every stock-changing operation goes through `applyDelta`, which inside the
 * caller's transaction:
 *   1. ensures a StockBalance row exists (INSERT .. ON CONFLICT DO NOTHING),
 *   2. locks it with SELECT .. FOR UPDATE (serializes concurrent writers),
 *   3. validates that on-hand never drops below reserved stock and in-transit
 *      never goes negative (the DB CHECK constraints are the backstop),
 *   4. applies the delta, bumps the optimistic version, and
 *   5. appends an immutable StockMovement ledger row,
 *   6. when batchId is given, locks the InventoryBatch and keeps
 *      quantityRemaining consistent (never negative).
 *
 * Because steps 2-5 share the row lock and the transaction, concurrent
 * requests cannot lose updates or drive stock negative.
 */
@Injectable()
export class StockLedgerService {
  /** Ensures the balance row exists, then locks it FOR UPDATE. */
  async lockBalance(
    tx: Tx,
    businessId: string,
    branchId: string,
    variantId: string,
  ): Promise<LockedBalance> {
    await tx.$executeRaw`
      INSERT INTO "StockBalance"
        ("id", "businessId", "branchId", "variantId",
         "quantityOnHand", "quantityReserved", "quantityInTransit",
         "version", "updatedAt")
      VALUES (${randomUUID()}::uuid, ${businessId}::uuid, ${branchId}::uuid,
              ${variantId}::uuid, 0, 0, 0, 1, now())
      ON CONFLICT ("branchId", "variantId") DO NOTHING`;

    const rows = await tx.$queryRaw<LockedBalance[]>`
      SELECT "id", "quantityOnHand", "quantityReserved", "quantityInTransit",
             "averageUnitCost", "version"
      FROM "StockBalance"
      WHERE "businessId" = ${businessId}::uuid
        AND "branchId" = ${branchId}::uuid
        AND "variantId" = ${variantId}::uuid
      FOR UPDATE`;

    const balance = rows[0];
    if (!balance) {
      // Should be unreachable — the INSERT above guarantees the row.
      throw new BadRequestException('Stock balance could not be initialized');
    }
    return balance;
  }

  /**
   * Locks an InventoryBatch row FOR UPDATE and returns its remaining qty.
   * Throws when the batch does not belong to the branch/variant.
   */
  async lockBatch(
    tx: Tx,
    businessId: string,
    branchId: string,
    variantId: string,
    batchId: string,
  ): Promise<{ id: string; quantityRemaining: Prisma.Decimal; status: string }> {
    const rows = await tx.$queryRaw<
      { id: string; quantityRemaining: Prisma.Decimal; status: string }[]
    >`
      SELECT "id", "quantityRemaining", "status"
      FROM "InventoryBatch"
      WHERE "businessId" = ${businessId}::uuid
        AND "branchId" = ${branchId}::uuid
        AND "variantId" = ${variantId}::uuid
        AND "id" = ${batchId}::uuid
      FOR UPDATE`;
    const batch = rows[0];
    if (!batch) {
      throw new BadRequestException('Batch not found for this branch and variant');
    }
    return batch;
  }

  /**
   * Applies a signed on-hand delta (and optional in-transit delta) atomically
   * and appends the StockMovement ledger row. Must be called inside a
   * transaction.
   */
  async applyDelta(tx: Tx, input: ApplyDeltaInput): Promise<ApplyDeltaResult> {
    const balance = await this.lockBalance(tx, input.businessId, input.branchId, input.variantId);

    const delta = dec(input.delta);
    const inTransitDelta = input.inTransitDelta === undefined ? null : dec(input.inTransitDelta);

    const onHandAfter = balance.quantityOnHand.plus(delta);
    // Available stock = onHand - reserved must stay >= 0, and onHand itself
    // must stay >= 0 (implied when reserved >= 0).
    if (onHandAfter.lt(balance.quantityReserved)) {
      throw new BadRequestException(
        `Insufficient stock: available ${balance.quantityOnHand
          .minus(balance.quantityReserved)
          .toString()} at this branch`,
      );
    }

    let inTransitAfter = balance.quantityInTransit;
    if (inTransitDelta !== null) {
      inTransitAfter = balance.quantityInTransit.plus(inTransitDelta);
      if (inTransitAfter.lt(0)) {
        throw new BadRequestException('Insufficient in-transit stock');
      }
    }

    // Batch-level guard: a negative delta against a specific batch cannot
    // exceed the batch's remaining quantity.
    if (input.batchId && delta.lt(0)) {
      const batch = await this.lockBatch(
        tx,
        input.businessId,
        input.branchId,
        input.variantId,
        input.batchId,
      );
      if (batch.quantityRemaining.lt(delta.neg())) {
        throw new BadRequestException('Insufficient quantity in the selected batch');
      }
      const remainingAfter = batch.quantityRemaining.plus(delta);
      await tx.$executeRaw`
        UPDATE "InventoryBatch"
        SET "quantityRemaining" = ${remainingAfter},
            "status" = CASE WHEN ${remainingAfter} = 0 AND "status" = 'ACTIVE'::"BatchStatus"
                            THEN 'DEPLETED'::"BatchStatus" ELSE "status" END,
            "updatedAt" = now()
        WHERE "id" = ${batch.id}::uuid`;
    } else if (input.batchId && delta.gt(0)) {
      // Positive delta into an existing batch (e.g. transfer receipt into a
      // known lot): top up remaining, capped by received.
      const batch = await this.lockBatch(
        tx,
        input.businessId,
        input.branchId,
        input.variantId,
        input.batchId,
      );
      const received = await tx.inventoryBatch.findUniqueOrThrow({
        where: { businessId_id: { businessId: input.businessId, id: batch.id } },
        select: { quantityReceived: true },
      });
      const remainingAfter = batch.quantityRemaining.plus(delta);
      if (remainingAfter.gt(received.quantityReceived)) {
        throw new BadRequestException('Batch receipt exceeds quantity received');
      }
      await tx.$executeRaw`
        UPDATE "InventoryBatch"
        SET "quantityRemaining" = ${remainingAfter},
            "status" = CASE WHEN ${remainingAfter} > 0 AND "status" = 'DEPLETED'::"BatchStatus"
                            THEN 'ACTIVE'::"BatchStatus" ELSE "status" END,
            "updatedAt" = now()
        WHERE "id" = ${batch.id}::uuid`;
    }

    // Weighted-average cost maintenance:
    //  - inbound qty WITH a unit cost blends into the running average
    //    (avg' = (onHand*avg + delta*cost) / onHandAfter); a zero/negative
    //    prior balance resets the average to the incoming cost;
    //  - outbound qty and cost-less movements leave the average untouched.
    const incomingCost = input.unitCost !== undefined && input.unitCost !== null
      ? dec(input.unitCost)
      : null;
    const priorAvg =
      balance.averageUnitCost === null || balance.averageUnitCost === undefined
        ? null
        : dec(balance.averageUnitCost);
    let nextAvg = priorAvg;
    if (delta.gt(0) && incomingCost !== null) {
      if (onHandAfter.gt(0)) {
        const priorValue =
          balance.quantityOnHand.gt(0) && priorAvg !== null
            ? balance.quantityOnHand.times(priorAvg)
            : new Prisma.Decimal(0);
        nextAvg = priorValue.plus(delta.times(incomingCost)).div(onHandAfter);
      } else {
        nextAvg = incomingCost;
      }
    }

    await tx.$executeRaw`
      UPDATE "StockBalance"
      SET "quantityOnHand" = ${onHandAfter},
          "quantityInTransit" = ${inTransitAfter},
          "averageUnitCost" = ${nextAvg},
          "version" = "version" + 1,
          "lastMovementAt" = ${input.occurredAt ?? new Date()},
          "updatedAt" = now()
      WHERE "id" = ${balance.id}::uuid`;

    const movement = await tx.stockMovement.create({
      data: {
        businessId: input.businessId,
        branchId: input.branchId,
        variantId: input.variantId,
        batchId: input.batchId ?? null,
        type: input.type,
        quantityDelta: delta,
        unitCost: input.unitCost ?? null,
        totalCost: input.totalCost ?? null,
        currency: input.currency ?? 'ETB',
        referenceType: input.referenceType,
        referenceId: input.referenceId,
        sourceKey: input.sourceKey ?? null,
        reason: input.reason ?? null,
        actorMembershipId: input.actorMembershipId ?? null,
        occurredAt: input.occurredAt ?? new Date(),
      },
      select: { id: true },
    });

    return {
      balanceId: balance.id,
      onHandBefore: balance.quantityOnHand,
      onHandAfter,
      inTransitBefore: balance.quantityInTransit,
      inTransitAfter,
      movementId: movement.id,
      averageUnitCost: nextAvg,
    };
  }

  /**
   * Sets on-hand to an absolute counted quantity (stocktake reconciliation).
   * Delta is computed against the CURRENT locked balance so intervening
   * movements are preserved. Returns null when already correct.
   */
  async applyCountedQuantity(
    tx: Tx,
    input: Omit<ApplyDeltaInput, 'delta'> & { countedQuantity: Prisma.Decimal | number | string },
  ): Promise<ApplyDeltaResult | null> {
    const balance = await this.lockBalance(tx, input.businessId, input.branchId, input.variantId);
    const delta = dec(input.countedQuantity).minus(balance.quantityOnHand);
    if (delta.isZero()) return null;
    // Reuse applyDelta — the row is already locked by this transaction, and
    // lockBalance's FOR UPDATE is re-entrant within the same tx.
    return this.applyDelta(tx, { ...input, delta });
  }
}
