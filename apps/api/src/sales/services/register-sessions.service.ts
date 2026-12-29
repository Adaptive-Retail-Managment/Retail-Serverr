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
import { hasPermission } from '../../business/permission-policy';
import type {
  CloseRegisterSessionDto,
  EnsureRegisterSessionDto,
  HandoverRegisterSessionDto,
  OpenRegisterSessionDto,
  RecordCashMovementDto,
  RegisterBranchConfigDto,
  RegisterSessionQueryDto,
  UpdateTerminalDto,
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
    select: { id: true, user: { select: { firstName: true, lastName: true } } },
  },
  closedByMembership: {
    select: { id: true, user: { select: { firstName: true, lastName: true } } },
  },
} as const;

type ShiftRow = Prisma.CashierShiftGetPayload<{ include: typeof SHIFT_INCLUDE }>;

/** BranchSetting keys for register automation (pos.register.* namespace). */
const CFG_AUTO_OPEN = 'pos.register.auto_open';
const CFG_OPENING_FLOAT = 'pos.register.opening_float';
const CFG_VARIANCE_THRESHOLD = 'pos.register.variance_review_threshold';
const CFG_STALE_HOURS = 'pos.register.stale_hours';

const OPEN_STATUSES: ShiftStatus[] = ['OPEN', 'CLOSING'];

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
    openedByName: `${s.cashierMembership.user.firstName} ${s.cashierMembership.user.lastName}`,
    openingFloat: num(s.openingCash),
    openingSource: s.openingSource ?? undefined,
    previousShiftId: s.previousShiftId ?? undefined,
    closedByMembershipId: s.closedByMembershipId,
    closedBy: s.closedByMembershipId,
    closedByName: s.closedByMembership
      ? `${s.closedByMembership.user.firstName} ${s.closedByMembership.user.lastName}`
      : undefined,
    closedAt: s.closedAt?.toISOString(),
    expectedCash: s.expectedCash === null ? undefined : num(s.expectedCash),
    actualCash: s.closingCash === null ? undefined : num(s.closingCash),
    difference: s.variance === null ? undefined : num(s.variance),
    closingNotes: s.closingNotes ?? undefined,
    requiresReview: s.requiresReview,
    reviewedAt: s.reviewedAt?.toISOString(),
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
    if (!hasPermission(effective, 'pos.access')) {
      throw new ForbiddenException('POS access required');
    }
    if (branchId) {
      await this.membership.validateBranchAccess(userId, businessId, branchId);
    }
    return membership;
  }

  private async requireSessionRead(userId: string, businessId: string) {
    const { membership, effective } = await this.effectivePermissions(userId, businessId);
    if (!hasPermission(effective, 'sales.view') && !hasPermission(effective, 'pos.access')) {
      throw new ForbiddenException('Sales view permission required');
    }
    return membership;
  }

  /** Register config + oversight requires sales.view (or ownership). */
  private async requireRegisterManage(userId: string, businessId: string, branchId: string) {
    const { membership, effective } = await this.effectivePermissions(userId, businessId);
    const canManage =
      membership.isOwner ||
      hasPermission(effective, 'branch.manage') ||
      hasPermission(effective, 'branch.operations');
    if (!canManage) {
      throw new ForbiddenException('Register configuration permission required');
    }
    await this.membership.validateBranchAccess(userId, businessId, branchId);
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

  /** Live expected cash for OPEN/CLOSING sessions; stored value once closed. */
  private async attachExpected(rows: ShiftRow[], db: Tx | PrismaService = this.prisma) {
    return Promise.all(
      rows.map(async (s) => {
        const dto = shiftToDto(s);
        if (OPEN_STATUSES.includes(s.status)) {
          dto.expectedCash = num(await this.expectedCash(db, s.businessId, s.id));
        }
        return dto;
      }),
    );
  }

  // ------------------------------------------------------- branch settings

  private async getSetting(
    tx: Tx | PrismaService,
    businessId: string,
    branchId: string,
    key: string,
  ) {
    const row = await tx.branchSetting.findUnique({
      where: { branchId_key: { branchId, key } },
      select: { value: true, businessId: true },
    });
    return row && row.businessId === businessId ? row.value : undefined;
  }

  private async branchConfig(tx: Tx | PrismaService, businessId: string, branchId: string) {
    const [autoOpen, openingFloat, threshold, staleHours] = await Promise.all([
      this.getSetting(tx, businessId, branchId, CFG_AUTO_OPEN),
      this.getSetting(tx, businessId, branchId, CFG_OPENING_FLOAT),
      this.getSetting(tx, businessId, branchId, CFG_VARIANCE_THRESHOLD),
      this.getSetting(tx, businessId, branchId, CFG_STALE_HOURS),
    ]);
    return {
      autoOpen: autoOpen === undefined ? true : autoOpen === true,
      openingFloat: typeof openingFloat === 'number' ? openingFloat : null,
      varianceReviewThreshold: typeof threshold === 'number' ? threshold : 0,
      staleHours: typeof staleHours === 'number' ? staleHours : 12,
    };
  }

  private async putSetting(
    tx: Tx,
    businessId: string,
    branchId: string,
    key: string,
    value: Prisma.InputJsonValue,
  ) {
    await tx.branchSetting.upsert({
      where: { branchId_key: { branchId, key } },
      update: { value, businessId },
      create: { businessId, branchId, key, value },
    });
  }

  /** Resolve the opening float: explicit → terminal override → branch default → 0. */
  private async resolveOpeningFloat(
    tx: Tx,
    businessId: string,
    branchId: string,
    terminal: { defaultOpeningFloat: Prisma.Decimal | null },
    explicit?: number,
  ): Promise<{ amount: Prisma.Decimal; source: string }> {
    if (explicit !== undefined) {
      return { amount: dec(explicit), source: 'MANUAL' };
    }
    if (terminal.defaultOpeningFloat !== null) {
      return { amount: dec(terminal.defaultOpeningFloat), source: 'TERMINAL' };
    }
    const branchFloat = await this.getSetting(tx, businessId, branchId, CFG_OPENING_FLOAT);
    if (typeof branchFloat === 'number') {
      return { amount: dec(branchFloat), source: 'BRANCH' };
    }
    return { amount: new Prisma.Decimal(0), source: 'DEFAULT' };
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

  /** Find the caller's own OPEN/CLOSING session on a branch, if any. */
  private async findOwnOpenSession(
    tx: Tx | PrismaService,
    businessId: string,
    branchId: string,
    membershipId: string,
  ) {
    return tx.cashierShift.findFirst({
      where: {
        businessId,
        branchId,
        cashierMembershipId: membershipId,
        status: { in: OPEN_STATUSES },
      },
      orderBy: { openedAt: 'desc' },
      include: SHIFT_INCLUDE,
    });
  }

  /**
   * Shared session creation. Runs inside the caller's transaction. The
   * partial unique indexes on CashierShift make concurrent opens safe — a
   * loser gets P2002 and must re-read instead of creating a duplicate.
   */
  private async createShift(
    tx: Tx,
    args: {
      businessId: string;
      branchId: string;
      membershipId: string;
      currency: string;
      terminalId?: string;
      explicitFloat?: number;
      previousShiftId?: string;
      openingSourceOverride?: string;
    },
  ) {
    const branch = await tx.branch.findFirst({
      where: { businessId: args.businessId, id: args.branchId },
      select: { id: true, isActive: true },
    });
    if (!branch) throw new NotFoundException('Branch not found');
    if (!branch.isActive) throw new BadRequestException('Branch is not active');

    const terminal = await this.resolveTerminal(
      tx,
      args.businessId,
      args.branchId,
      args.terminalId,
    );

    // One open session per terminal and per cashier per branch.
    const terminalConflict = await tx.cashierShift.findFirst({
      where: {
        businessId: args.businessId,
        branchId: args.branchId,
        terminalId: terminal.id,
        status: { in: OPEN_STATUSES },
      },
      select: { id: true, cashierMembershipId: true },
    });
    if (terminalConflict && terminalConflict.cashierMembershipId !== args.membershipId) {
      throw new ConflictException({
        code: 'REGISTER_OCCUPIED',
        message: 'This register already has an open session — handover required',
      });
    }
    const cashierConflict = await tx.cashierShift.findFirst({
      where: {
        businessId: args.businessId,
        branchId: args.branchId,
        cashierMembershipId: args.membershipId,
        status: { in: OPEN_STATUSES },
      },
      select: { id: true },
    });
    if (cashierConflict) {
      throw new ConflictException('You already have an open register session on this branch');
    }

    const float = await this.resolveOpeningFloat(
      tx,
      args.businessId,
      args.branchId,
      terminal,
      args.explicitFloat,
    );
    if (float.amount.lt(0)) throw new BadRequestException('Opening float cannot be negative');

    return tx.cashierShift.create({
      data: {
        businessId: args.businessId,
        branchId: args.branchId,
        terminalId: terminal.id,
        cashierMembershipId: args.membershipId,
        status: 'OPEN',
        openingCash: float.amount,
        openingSource: args.openingSourceOverride ?? float.source,
        previousShiftId: args.previousShiftId ?? null,
        currency: args.currency,
      },
      include: SHIFT_INCLUDE,
    });
  }

  // ------------------------------------------------------------------ open

  async openSession(
    userId: string,
    businessId: string,
    branchId: string,
    dto: OpenRegisterSessionDto,
  ) {
    const membership = await this.requirePos(userId, businessId, branchId);

    const business = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { defaultCurrency: true },
    });

    return this.prisma.$transaction(async (tx) => {
      const shift = await this.createShift(tx, {
        businessId,
        branchId,
        membershipId: membership.membershipId,
        currency: business.defaultCurrency,
        terminalId: dto.terminalId,
        explicitFloat: dto.openingFloat,
      });
      return shiftToDto(shift);
    });
  }

  /**
   * Idempotent auto-open/resume used when a cashier enters POS. Returns the
   * caller's active session, creating one from configured floats when none
   * exists. Safe under concurrent calls — the unique indexes guarantee a
   * single active session per register and per cashier.
   */
  async ensureSession(
    userId: string,
    businessId: string,
    branchId: string,
    dto: EnsureRegisterSessionDto,
  ) {
    const membership = await this.requirePos(userId, businessId, branchId);

    const existing = await this.findOwnOpenSession(
      this.prisma,
      businessId,
      branchId,
      membership.membershipId,
    );
    if (existing) {
      const [dtoRow] = await this.attachExpected([existing]);
      return { ...dtoRow, resumed: true };
    }

    const config = await this.branchConfig(this.prisma, businessId, branchId);
    if (!config.autoOpen) {
      throw new ForbiddenException('Automatic register opening is disabled for this branch');
    }

    const business = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { defaultCurrency: true },
    });

    try {
      const shift = await this.prisma.$transaction(async (tx) => {
        // Re-check inside the transaction — a concurrent ensure may have won.
        const raced = await this.findOwnOpenSession(
          tx,
          businessId,
          branchId,
          membership.membershipId,
        );
        if (raced) return raced;
        return this.createShift(tx, {
          businessId,
          branchId,
          membershipId: membership.membershipId,
          currency: business.defaultCurrency,
          terminalId: dto.terminalId,
        });
      });
      const [dtoRow] = await this.attachExpected([shift]);
      return { ...dtoRow, resumed: false };
    } catch (err) {
      // Unique-index race: another request created the session first — resume it.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const raced = await this.findOwnOpenSession(
          this.prisma,
          businessId,
          branchId,
          membership.membershipId,
        );
        if (raced) {
          const [dtoRow] = await this.attachExpected([raced]);
          return { ...dtoRow, resumed: true };
        }
      }
      throw err;
    }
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
        status: { in: OPEN_STATUSES },
      },
      orderBy: { openedAt: 'desc' },
      include: SHIFT_INCLUDE,
    });
    if (!shift) return null;
    const [dto] = await this.attachExpected([shift]);
    return dto;
  }

  async getSession(userId: string, businessId: string, sessionId: string) {
    await this.requireSessionRead(userId, businessId);
    const shift = await this.prisma.cashierShift.findFirst({
      where: { businessId, id: sessionId },
      include: SHIFT_INCLUDE,
    });
    if (!shift) throw new NotFoundException('Register session not found');
    await this.membership.validateBranchAccess(userId, businessId, shift.branchId);
    const [dto] = await this.attachExpected([shift]);

    const handovers = await this.prisma.registerHandover.findMany({
      where: {
        businessId,
        OR: [{ fromShiftId: shift.id }, { toShiftId: shift.id }],
      },
      orderBy: { createdAt: 'asc' },
    });
    return {
      ...dto,
      handovers: handovers.map((h) => ({
        id: h.id,
        fromMembershipId: h.fromMembershipId,
        toMembershipId: h.toMembershipId,
        expectedCash: num(h.expectedCash),
        actualCash: num(h.actualCash),
        variance: num(h.variance),
        notes: h.notes ?? undefined,
        createdAt: h.createdAt.toISOString(),
      })),
    };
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
    return { items: await this.attachExpected(rows), total, page, pageSize };
  }

  /**
   * Members eligible to receive a register on this branch: ACTIVE
   * memberships whose role grants effective POS access (or owners) and who
   * can access the branch under the same rules as validateBranchAccess.
   */
  async listRegisterCashiers(userId: string, businessId: string, branchId: string) {
    await this.requirePos(userId, businessId, branchId);

    const memberships = await this.prisma.membership.findMany({
      where: {
        businessId,
        status: 'ACTIVE',
        OR: [
          { isOwner: true },
          {
            role: {
              rolePermissions: {
                some: {
                  permission: {
                    code: { in: ['pos.access', 'full_access', 'manage', 'pos'] },
                  },
                },
              },
            },
          },
        ],
      },
      select: {
        id: true,
        isOwner: true,
        user: { select: { firstName: true, lastName: true } },
        role: { select: { code: true } },
        branchAssignments: {
          where: { revokedAt: null },
          select: { branchId: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    return memberships
      .filter((m) => {
        // Same branch rule as MembershipService.validateBranchAccess:
        // explicit assignments win; with none, only OWNER reaches the branch.
        if (m.branchAssignments.length > 0) {
          return m.branchAssignments.some((a) => a.branchId === branchId);
        }
        return m.isOwner || m.role.code === 'OWNER';
      })
      .map((m) => ({
        membershipId: m.id,
        displayName: `${m.user.firstName} ${m.user.lastName}`,
        role: m.role.code,
        isOwner: m.isOwner,
      }));
  }

  /** All currently open sessions — manager oversight / stale-session view. */
  async listOpenSessions(userId: string, businessId: string, branchId?: string) {
    await this.requireSessionRead(userId, businessId);
    if (branchId) {
      await this.membership.validateBranchAccess(userId, businessId, branchId);
    }
    const rows = await this.prisma.cashierShift.findMany({
      where: {
        businessId,
        status: { in: OPEN_STATUSES },
        ...(branchId ? { branchId } : {}),
      },
      include: SHIFT_INCLUDE,
      orderBy: { openedAt: 'asc' },
    });
    return this.attachExpected(rows);
  }

  // ------------------------------------------------------------------ config

  async getBranchConfig(userId: string, businessId: string, branchId: string) {
    await this.requirePos(userId, businessId, branchId);
    const [config, terminals] = await Promise.all([
      this.branchConfig(this.prisma, businessId, branchId),
      this.prisma.posTerminal.findMany({
        where: { businessId, branchId, archivedAt: null },
        orderBy: { code: 'asc' },
        select: {
          id: true,
          code: true,
          name: true,
          status: true,
          defaultOpeningFloat: true,
        },
      }),
    ]);
    return {
      ...config,
      terminals: terminals.map((t) => ({
        id: t.id,
        code: t.code,
        name: t.name,
        status: t.status,
        defaultOpeningFloat: t.defaultOpeningFloat === null ? null : num(t.defaultOpeningFloat),
      })),
    };
  }

  async updateBranchConfig(
    userId: string,
    businessId: string,
    branchId: string,
    dto: RegisterBranchConfigDto,
  ) {
    await this.requireRegisterManage(userId, businessId, branchId);
    return this.prisma.$transaction(async (tx) => {
      if (dto.autoOpen !== undefined) {
        await this.putSetting(tx, businessId, branchId, CFG_AUTO_OPEN, dto.autoOpen);
      }
      if (dto.openingFloat !== undefined) {
        if (dto.openingFloat === null) {
          await tx.branchSetting.deleteMany({
            where: { businessId, branchId, key: CFG_OPENING_FLOAT },
          });
        } else {
          await this.putSetting(tx, businessId, branchId, CFG_OPENING_FLOAT, dto.openingFloat);
        }
      }
      if (dto.varianceReviewThreshold !== undefined) {
        await this.putSetting(
          tx,
          businessId,
          branchId,
          CFG_VARIANCE_THRESHOLD,
          dto.varianceReviewThreshold,
        );
      }
      if (dto.staleHours !== undefined) {
        await this.putSetting(tx, businessId, branchId, CFG_STALE_HOURS, dto.staleHours);
      }
      return this.branchConfig(tx, businessId, branchId);
    });
  }

  async updateTerminal(
    userId: string,
    businessId: string,
    branchId: string,
    terminalId: string,
    dto: UpdateTerminalDto,
  ) {
    await this.requireRegisterManage(userId, businessId, branchId);
    const terminal = await this.prisma.posTerminal.findFirst({
      where: { businessId, branchId, id: terminalId },
    });
    if (!terminal) throw new NotFoundException('POS terminal not found for this branch');

    return this.prisma.posTerminal.update({
      where: { businessId_branchId_id: { businessId, branchId, id: terminalId } },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.defaultOpeningFloat !== undefined
          ? { defaultOpeningFloat: dto.defaultOpeningFloat }
          : {}),
      },
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        defaultOpeningFloat: true,
      },
    });
  }

  // ------------------------------------------------------------------ movements

  /** Manual cash in/out against the caller's own open session. */
  async recordMovement(
    userId: string,
    businessId: string,
    sessionId: string,
    dto: RecordCashMovementDto,
  ) {
    const membership = await this.requirePos(userId, businessId);
    const amount = dec(dto.amount);
    if (amount.lte(0)) throw new BadRequestException('Amount must be positive');
    if (dto.type === 'CASH_OUT' && !dto.reason?.trim()) {
      throw new BadRequestException('A reason is required for cash out');
    }

    const shift = await this.prisma.cashierShift.findFirst({
      where: { businessId, id: sessionId },
      select: { branchId: true, cashierMembershipId: true, status: true },
    });
    if (!shift) throw new NotFoundException('Register session not found');
    await this.membership.validateBranchAccess(userId, businessId, shift.branchId);
    if (shift.cashierMembershipId !== membership.membershipId) {
      throw new ForbiddenException('Only the session cashier can record cash movements');
    }
    if (!OPEN_STATUSES.includes(shift.status)) {
      throw new ConflictException('Register session is not open');
    }

    const { defaultCurrency } = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { defaultCurrency: true },
    });
    const movement = await this.prisma.shiftCashMovement.create({
      data: {
        businessId,
        shiftId: sessionId,
        type: dto.type as CashMovementType,
        amount,
        currency: defaultCurrency,
        reason: dto.reason?.trim() || null,
        recordedByUserId: membership.membershipId,
        occurredAt: new Date(),
      },
    });
    return {
      id: movement.id,
      type: movement.type,
      amount: num(movement.amount),
      reason: movement.reason ?? undefined,
      occurredAt: movement.occurredAt.toISOString(),
    };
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
      if (!hasPermission(effective, 'sales.view')) {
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
      const config = await this.branchConfig(tx, businessId, shift.branchId);
      const requiresReview = variance.abs().gt(dec(config.varianceReviewThreshold));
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
          closingNotes: dto.notes?.trim() || null,
          requiresReview,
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

  /** Manager review: mark a closed session RECONCILED. */
  async reviewSession(userId: string, businessId: string, sessionId: string) {
    const { effective } = await this.effectivePermissions(userId, businessId);
    if (!hasPermission(effective, 'sales.view')) {
      throw new ForbiddenException('Sales view permission required');
    }
    const membership = await this.membership.validateBusinessAccess(userId, businessId);

    const shift = await this.prisma.cashierShift.findFirst({
      where: { businessId, id: sessionId },
      select: { branchId: true, status: true },
    });
    if (!shift) throw new NotFoundException('Register session not found');
    await this.membership.validateBranchAccess(userId, businessId, shift.branchId);
    if (shift.status !== 'CLOSED') {
      throw new ConflictException('Only closed sessions can be reviewed');
    }

    const updated = await this.prisma.cashierShift.updateMany({
      where: { businessId, id: sessionId, status: 'CLOSED' },
      data: {
        status: 'RECONCILED',
        reviewedAt: new Date(),
        reviewedByMembershipId: membership.membershipId,
        version: { increment: 1 },
      },
    });
    if (updated.count === 0) {
      throw new ConflictException('Register session is not awaiting review');
    }
    const row = await this.prisma.cashierShift.findUniqueOrThrow({
      where: { businessId_id: { businessId, id: sessionId } },
      include: SHIFT_INCLUDE,
    });
    const [dto] = await this.attachExpected([row]);
    return dto;
  }

  // ------------------------------------------------------------------ handover

  /**
   * Transfer register responsibility: the outgoing cashier (or an overseeing
   * manager) counts the physical cash, the from-session closes with the
   * reconciliation, and a new accountable session opens for the incoming
   * cashier carrying the counted balance forward.
   */
  async handover(
    userId: string,
    businessId: string,
    sessionId: string,
    dto: HandoverRegisterSessionDto,
  ) {
    const membership = await this.requirePos(userId, businessId);
    const actualCash = dec(dto.actualCash);
    if (actualCash.lt(0)) throw new BadRequestException('Counted cash cannot be negative');

    const shift = await this.prisma.cashierShift.findFirst({
      where: { businessId, id: sessionId },
      include: SHIFT_INCLUDE,
    });
    if (!shift) throw new NotFoundException('Register session not found');
    await this.membership.validateBranchAccess(userId, businessId, shift.branchId);
    if (shift.status !== 'OPEN') {
      throw new ConflictException('Register session is not open');
    }

    // The session cashier hands over themselves; managers/owners may do it
    // as an authorized override (e.g. abandoned shift).
    const isOwnerCashier = shift.cashierMembershipId === membership.membershipId;
    if (!isOwnerCashier) {
      const { effective } = await this.effectivePermissions(userId, businessId);
      if (!hasPermission(effective, 'sales.view')) {
        throw new ForbiddenException('Only the session cashier or a manager can hand over');
      }
    }
    if (dto.toMembershipId === shift.cashierMembershipId) {
      throw new BadRequestException('Handover target must be a different cashier');
    }

    // Incoming cashier must be an ACTIVE member with pos.access on this branch.
    const target = await this.prisma.membership.findUnique({
      where: { businessId_id: { businessId, id: dto.toMembershipId } },
      select: { id: true, userId: true, status: true },
    });
    if (!target || target.status !== 'ACTIVE') {
      throw new NotFoundException('Incoming cashier membership not found');
    }
    const targetPerms = await this.membership.getUserPermissions(target.userId, businessId);
    if (!hasPermission(targetPerms, 'pos.access')) {
      throw new ForbiddenException('Incoming cashier does not have POS access');
    }
    await this.membership.validateBranchAccess(target.userId, businessId, shift.branchId);

    const business = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { defaultCurrency: true },
    });

    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.cashierShift.findFirst({
        where: { businessId, id: sessionId, status: 'OPEN' },
        select: { id: true },
      });
      if (!locked) throw new ConflictException('Register session is not open');

      const expected = await this.expectedCash(tx, businessId, shift.id);
      const variance = actualCash.minus(expected);
      const now = new Date();

      await tx.cashierShift.update({
        where: { businessId_id: { businessId, id: shift.id } },
        data: {
          status: 'CLOSED',
          closingCash: actualCash,
          expectedCash: expected,
          variance,
          closingNotes: `Handover: ${dto.notes?.trim() ?? 'register transfer'}`,
          closedAt: now,
          closedByMembershipId: membership.membershipId,
          version: { increment: 1 },
        },
      });

      const next = await tx.cashierShift.create({
        data: {
          businessId,
          branchId: shift.branchId,
          terminalId: shift.terminalId,
          cashierMembershipId: dto.toMembershipId,
          status: 'OPEN',
          openingCash: actualCash,
          openingSource: 'HANDOVER',
          previousShiftId: shift.id,
          currency: business.defaultCurrency,
        },
        include: SHIFT_INCLUDE,
      });

      const record = await tx.registerHandover.create({
        data: {
          businessId,
          branchId: shift.branchId,
          terminalId: shift.terminalId,
          fromShiftId: shift.id,
          toShiftId: next.id,
          fromMembershipId: shift.cashierMembershipId,
          toMembershipId: dto.toMembershipId,
          expectedCash: expected,
          actualCash,
          variance,
          currency: shift.currency,
          notes: dto.notes?.trim() || null,
          createdAt: now,
        },
      });

      const [fromDto] = await this.attachExpected(
        [
          await tx.cashierShift.findUniqueOrThrow({
            where: { businessId_id: { businessId, id: shift.id } },
            include: SHIFT_INCLUDE,
          }),
        ],
        tx,
      );
      const [toDto] = await this.attachExpected([next], tx);
      return {
        handover: {
          id: record.id,
          fromShiftId: record.fromShiftId,
          toShiftId: record.toShiftId,
          fromMembershipId: record.fromMembershipId,
          toMembershipId: record.toMembershipId,
          expectedCash: num(record.expectedCash),
          actualCash: num(record.actualCash),
          variance: num(record.variance),
          notes: record.notes ?? undefined,
          createdAt: record.createdAt.toISOString(),
        },
        fromSession: fromDto,
        toSession: { ...toDto, resumed: false, created: true },
      };
    });
  }
}
