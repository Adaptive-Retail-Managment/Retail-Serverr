import { ConflictException, Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';

const TTL_MS = 24 * 60 * 60 * 1000;

type Tx = Prisma.TransactionClient;

/**
 * API-scope idempotency on top of the IdempotencyRecord table.
 *
 * Mutating inventory endpoints accept an optional client `idempotencyKey`.
 * Usage per operation:
 *
 *   const replay = await idem.replay(businessId, key, dto);
 *   if (replay) return replay;
 *   return prisma.$transaction(async (tx) => {
 *     await idem.begin(tx, businessId, key, dto);
 *     ...stock mutations...
 *     const response = {...};
 *     await idem.complete(tx, businessId, key, response);
 *     return response;
 *   });
 *
 * `begin` inserts a placeholder row inside the SAME transaction as the stock
 * mutations, so the unique (businessId, scope, key) index serializes
 * concurrent duplicates: the loser fails with P2002 and its whole transaction
 * — including any stock changes — rolls back. `complete` fills in the stored
 * response so later replays return it without re-applying.
 */
@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  static hash(body: unknown): string {
    return createHash('sha256')
      .update(JSON.stringify(body ?? null))
      .digest('hex');
  }

  /** Returns the stored response for a completed record, or null. */
  async replay<T>(
    businessId: string,
    key: string | undefined,
    request: unknown,
  ): Promise<T | null> {
    if (!key) return null;
    const requestHash = IdempotencyService.hash(request);
    const existing = await this.prisma.idempotencyRecord.findFirst({
      where: { businessId, scope: 'API', key },
    });
    if (!existing) return null;
    if (existing.requestHash !== requestHash || existing.responseStatus === 0) {
      // Same key, different payload — or a concurrent request still in
      // flight. Either way the caller must not re-apply the operation.
      throw new ConflictException('Idempotency key was already used with a different request');
    }
    return existing.responseBody as T;
  }

  /** Claims the key inside the mutation transaction. */
  async begin(
    tx: Tx,
    businessId: string,
    key: string | undefined,
    request: unknown,
  ): Promise<void> {
    if (!key) return;
    try {
      await tx.idempotencyRecord.create({
        data: {
          businessId,
          scope: 'API',
          key,
          requestHash: IdempotencyService.hash(request),
          responseStatus: 0,
          responseBody: {},
          expiresAt: new Date(Date.now() + TTL_MS),
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Duplicate request: operation is already being processed');
      }
      throw error;
    }
  }

  /** Stores the operation response for future replays. */
  async complete(
    tx: Tx,
    businessId: string,
    key: string | undefined,
    response: unknown,
  ): Promise<void> {
    if (!key) return;
    await tx.idempotencyRecord.update({
      where: {
        businessId_scope_key: { businessId, scope: 'API', key },
      },
      data: {
        responseStatus: 201,
        responseBody: (response ?? {}) as Prisma.InputJsonValue,
      },
    });
  }
}
