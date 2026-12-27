import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CashMovementType, Prisma, ShiftStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { MembershipService } from '../../business/services/membership.service';
import type {
  CloseRegisterSessionDto,
  OpenRegisterSessionDto,
  RegisterSessionQueryDto,
} from '../dto/register-session.dto';

type Tx = Prisma.TransactionClient;
const dec = (v: Prisma.Decimal | number | string) => new Prisma.Decimal(v);
const num = (v: Prisma.Decimal | number | null | undefined) =>
  v === null || v === undefined ? 0 : Number(v);

/** Cash-increasing movement types; everything else reduces the drawer. */
const CASH_SIGN: Record<CashMovementType, 1 | -1> = {
  CASH_IN: 1,
  FLOAT_IN: 1,
  SALE: 1,
  CASH_OUT: -1,
  FLOAT_OUT: -1,
  REFUND: -1,
};

const SHIFT_INCLUDE = {
  terminal: { select: { id: true, code: true, name: true, status: true } },
  cashierMembership: {
    select: { id: true, user: { select: { fullName: true } } },
  },
  closedByMembership: {
    select: { id: true, user: { select: { fullName: true } } },
  },
} as const;

type ShiftRow = Prisma.CashierShiftGetPayload<{ include: typeof SHIFT_INCLUDE }>;

function shiftToDto(s: ShiftRow) {
  return {
    id: s.id,
    businessId: s.businessId,
    branchId: s.branchId,
    terminalId: s.terminalId,
    registerName: s.terminal.name,
    registerCode: s.terminal.code,
    cashierMembershipId: s.cashierMembershipId,
    openedBy: s.cashierMembershipId,
    openedByName: s.cashierMembership.user.fullName,
    openingFloat: num(s.openingCash),
    closedByMembershipId: s.closedByMembership?.id ?? null,
    closedBy: s.closedByMembership?.id ?? null,
    closedByName: s.closedByMembership?.user.fullName ?? null,
    closedAt: s.closedAt?.toISOString(),
    expectedCash: s.expectedCash === null ? undefined : num(s.expectedCash),
    actualCash: s.closingCash === null ? undefined : num(s.closingCash),
    difference: s.variance === null ? undefined : num(s.variance),
    status: s.status === 'OPEN' ? 'open' : 'closed',
    shiftStatus: s.status,
    currency: s.currency,
    createdAt: s.openedAt.toISOString(),
    openedAt: s.openedAt.toISOString(),
  };
}

@Injectable()
export class RegisterSessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly membership: MembershipService,
  ) {}

  /** Effective permissions mirror SalesService: owners bypass role grants. */
  private async effectivePermissions(userId: string, businessId: string) {
    const membership = await this.membership.validateBusinessAccess(userId, businessId);
    const permissions = await this.membership.getUserPermissions(userId, businessId);
    const effective = membership.isOwner
      ? [...permissions, 'pos.access', 'sales.view']
      : permissions;
    return { membership, effective };
  }

  private async requirePos(userId: string, businessId: string, branchId?: string) {
    const { membership, effective } = await this.effectivePermissions(userId, businessId);
    if (!effective.includes('pos.access')) {
      throw new ForbiddenException('POS access required');
    }
    if (branchId) {
      await this.membership.validateBranchAccess(userId, businessId, branchId);
    }
    return membership;
  }

  private async requireSessionRead(userId: string, businessId: string) {
    const { membership, effective } = await this.effectivePermissions(userId, businessId);
    if (!effective.includes('sales.view') && !effective.includes('pos.access')) {
      throw new ForbiddenException('Sales view permission required');
    }
    return membership;
  }

  /** Expected drawer cash = opening float + signed cash movements. */
  private async expectedCash(tx: Tx | PrismaService, businessId: string, shiftId: string) {
    const movements = await tx.shiftCashMovement.findMany({
      where: { businessId, shiftId },
      select: { type: true, amount: true },
    });
    const movementTotal = movements.reduce(
      (acc, m) => acc.plus(dec(m.amount).times(CASH_SIGN[m.type])),
      new Prisma.Decimal(0),
    );
    const shift = await tx.cashierShift.findUniqueOrThrow({
      where: { businessId_id: { businessId, id: shiftId } },
      select: { openingCash: true },
    });
    return dec(shift.openingCash).plus(movementTotal);
  }

  /**
   * Resolve the POS terminal for a session. An explicit terminalId must be an
   * ACTIVE terminal of the same branch. When omitted, the branch's first
   * ACTIVE terminal is used; if the branch has none, a default register
   * (TILL-01, TILL-02, …) is provisioned so a session can always open.
   */
  private async resolveTerminal(tx: Tx, businessId: string, branchId: string, terminalId?: string) {
    if (terminalId) {
      const terminal = await tx.posTerminal.findFirst({
        where: { businessId, branchId, id: terminalId },
      });
      if (!terminal) throw new NotFoundException('POS terminal not found for this branch');
      if (terminal.status !== 'ACTIVE') {
        throw new BadRequestException('POS terminal is not active');
      }
      return terminal;
    }

    const existing = await tx.posTerminal.findFirst({
      where: { businessId, branchId, status: 'ACTIVE', archivedAt: null },
      orderBy: { createdAt: 'asc' },
    });
    if (existing) return existing;

    const taken = new Set(
      (
        await tx.posTerminal.findMany({
          where: { businessId, branchId },
          select: { code: true },
        })
      ).map((t) => t.code),
    );
    for (let i = 1; i <= 99; i++) {
      const code = `TILL-${String(i).padStart(2, '0')}`;
      if (taken.has(code)) continue;
      try {
        return await tx.posTerminal.create({
          data: { businessId, branchId, code, name: `Register ${i}` },
        });
      } catch {
        // Unique race on (branchId, code) — try the next code.
      }
    }
    throw new ConflictException('Could not provision a POS terminal for this branch');
  }

  // ------------------------------------------------------------------ open

  async openSession(
    userId: string,
    businessId: string,
    branchId: string,
    dto: OpenRegisterSessionDto,
  ) {
    const membership = await this.requirePos(userId, businessId, branchId);
    const openingCash = dec(dto.openingFloat);
    if (openingCash.lt(0)) throw new BadRequestException('Opening float cannot be negative');

    const business = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { defaultCurrency: true },
    });

    return this.prisma.$transaction(async (tx) => {
      const branch = await tx.branch.findFirst({
        where: { businessId, id: branchId },
        select: { id: true, isActive: true },
      });
      if (!branch) throw new NotFoundException('Branch not found');
      if (!branch.isActive) throw new BadRequestException('Branch is not active');

      const terminal = await this.resolveTerminal(tx, businessId, branchId, dto.terminalId);

      // One open session per terminal and per cashier per branch.
      const terminalConflict = await tx.cashierShift.findFirst({
        where: {
          businessId,
          branchId,
          terminalId: terminal.id,
          status: { in: ['OPEN', 'CLOSING'] },
        },
        select: { id: true },
      });
      if (terminalConflict) {
        throw new ConflictException('This register already has an open session');
      }
      const cashierConflict = await tx.cashierShift.findFirst({
        where: {
          businessId,
          branchId,
          cashierMembershipId: membership.membershipId,
          status: { in: ['OPEN', 'CLOSING'] },
        },
        select: { id: true },
      });
      if (cashierConflict) {
        throw new ConflictException('You already have an open register session on this branch');
      }

      const shift = await tx.cashierShift.create({
        data: {
          businessId,
          branchId,
          terminalId: terminal.id,
          cashierMembershipId: membership.membershipId,
          status: 'OPEN',
          openingCash,
          currency: business.defaultCurrency,
        },
        include: SHIFT_INCLUDE,
      });
      return shiftToDto(shift);
    });
  }

  // ------------------------------------------------------------------ read

  /** The caller's own open session for a branch (null when none). */
  async getOpenSession(userId: string, businessId: string, branchId: string) {
    const membership = await this.requireSessionRead(userId, businessId);
    await this.membership.validateBranchAccess(userId, businessId, branchId);
    const shift = await this.prisma.cashierShift.findFirst({
      where: {
        businessId,
        branchId,
        cashierMembershipId: membership.membershipId,
        status: { in: ['OPEN', 'CLOSING'] },
      },
      orderBy: { openedAt: 'desc' },
      include: SHIFT_INCLUDE,
    });
    return shift ? shiftToDto(shift) : null;
  }

  async getSession(userId: string, businessId: string, sessionId: string) {
    await this.requireSessionRead(userId, businessId);
    const shift = await this.prisma.cashierShift.findFirst({
      where: { businessId, id: sessionId },
      include: SHIFT_INCLUDE,
    });
    if (!shift) throw new NotFoundException('Register session not found');
    await this.membership.validateBranchAccess(userId, businessId, shift.branchId);
    return shiftToDto(shift);
  }

  async listSessions(userId: string, businessId: string, query: RegisterSessionQueryDto) {
    await this.requireSessionRead(userId, businessId);
    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 20, 100);
    const where: Prisma.CashierShiftWhereInput = {
      businessId,
      ...(query.branchId ? { branchId: query.branchId } : {}),
      ...(query.status ? { status: query.status as ShiftStatus } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.cashierShift.findMany({
        where,
        include: SHIFT_INCLUDE,
        orderBy: { openedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.cashierShift.count({ where }),
    ]);
    return { items: rows.map(shiftToDto), total, page, pageSize };
  }

  // ------------------------------------------------------------------ close

  async closeSession(
    userId: string,
    businessId: string,
    sessionId: string,
    dto: CloseRegisterSessionDto,
  ) {
    const membership = await this.requirePos(userId, businessId);
    const actualCash = dec(dto.actualCash);
    if (actualCash.lt(0)) throw new BadRequestException('Counted cash cannot be negative');

    const existing = await this.prisma.cashierShift.findFirst({
      where: { businessId, id: sessionId },
      select: { branchId: true, cashierMembershipId: true },
    });
    if (!existing) throw new NotFoundException('Register session not found');
    await this.membership.validateBranchAccess(userId, businessId, existing.branchId);

    // Only the session's own cashier may close it, unless the caller holds
    // sales.view (owner/manager oversight).
    if (existing.cashierMembershipId !== membership.membershipId) {
      const { effective } = await this.effectivePermissions(userId, businessId);
      if (!effective.includes('sales.view')) {
        throw new ForbiddenException("Cannot close another cashier's register session");
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const shift = await tx.cashierShift.findFirst({
        where: { businessId, id: sessionId },
        include: SHIFT_INCLUDE,
      });
      if (!shift) throw new NotFoundException('Register session not found');
      if (shift.status !== 'OPEN') {
        throw new ConflictException('Register session is already closed');
      }

      // Server-side expected cash — never trust a client-submitted balance.
      const expected = await this.expectedCash(tx, businessId, shift.id);
      const variance = actualCash.minus(expected);
      const closedAt = new Date();

      // Guarded update: only an OPEN row transitions, so a concurrent close
      // loses the race instead of double-recording.
      const updated = await tx.cashierShift.updateMany({
        where: { businessId, id: shift.id, status: 'OPEN' },
        data: {
          status: 'CLOSED',
          closingCash: actualCash,
          expectedCash: expected,
          variance,
          closedAt,
          closedByMembershipId: membership.membershipId,
          version: { increment: 1 },
        },
      });
      if (updated.count === 0) {
        throw new ConflictException('Register session is already closed');
      }

      const row = await tx.cashierShift.findUniqueOrThrow({
        where: { businessId_id: { businessId, id: shift.id } },
        include: SHIFT_INCLUDE,
      });
      return shiftToDto(row);
    });
  }
}
