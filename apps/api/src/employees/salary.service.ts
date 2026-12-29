import { userName } from '../common/user-name';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { MembershipService } from '../business/services/membership.service';
import { hasPermission } from '../business/permission-policy';
import type {
  RecordSalaryPaymentDto,
  SalaryRecordQueryDto,
  SalaryTermsDto,
  UpsertSalaryRecordDto,
} from './dto/salary.dto';

const dec = (v: Prisma.Decimal | number | string) => new Prisma.Decimal(v);
const num = (v: Prisma.Decimal | number | null | undefined) =>
  v === null || v === undefined ? 0 : Number(v);

function periodStatus(amountDue: Prisma.Decimal, amountPaid: Prisma.Decimal): string {
  const remaining = amountDue.minus(amountPaid);
  if (remaining.lte(0)) return 'PAID';
  return amountPaid.gt(0) ? 'PARTIAL' : 'UNPAID';
}

function paymentToDto(p: {
  id: string;
  amount: Prisma.Decimal;
  paidAt: Date;
  method: string;
  reference: string | null;
  notes: string | null;
  recordedBy?: { user: { firstName: string; lastName: string } } | null;
}) {
  return {
    id: p.id,
    amount: num(p.amount),
    paidAt: p.paidAt.toISOString(),
    method: p.method,
    reference: p.reference ?? undefined,
    notes: p.notes ?? undefined,
    recordedBy: p.recordedBy ? userName(p.recordedBy.user) : undefined,
  };
}

const RECORD_INCLUDE = {
  employee: { select: { id: true, fullName: true, employeeCode: true } },
  payments: {
    orderBy: { paidAt: 'asc' as const },
    include: { recordedBy: { select: { user: { select: { firstName: true, lastName: true } } } } },
  },
} as const;

type RecordRow = Prisma.SalaryRecordGetPayload<{ include: typeof RECORD_INCLUDE }>;

function recordToDto(r: RecordRow) {
  const due = dec(r.amountDue);
  const paid = dec(r.amountPaid);
  return {
    id: r.id,
    businessId: r.businessId,
    employeeId: r.employee.id,
    employeeName: r.employee.fullName,
    employeeCode: r.employee.employeeCode,
    periodType: r.periodType,
    periodKey: r.periodKey,
    amountDue: num(due),
    amountPaid: num(paid),
    remaining: num(due.minus(paid)),
    status: periodStatus(due, paid),
    currency: r.currency,
    payments: r.payments.map(paymentToDto),
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

/**
 * Salary tracking — deliberately simple:
 *  - Employee carries agreed terms (salaryType + salaryAmount).
 *  - Each SalaryRecord is ONE obligation per employee per period
 *    (unique businessId+employeeId+periodKey) — the salary expense is
 *    recognized exactly once per period.
 *  - SalaryPayments are partial/full settlements against that record;
 *    amountPaid accumulates transactionally under a row lock so partial
 *    and remaining payments can never double-count or overpay.
 */
@Injectable()
export class SalaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly membershipService: MembershipService,
  ) {}

  private async requireManage(userId: string, businessId: string) {
    const membership = await this.membershipService.validateBusinessAccess(userId, businessId);
    const permissions = await this.membershipService.getUserPermissions(userId, businessId);
    const effective = membership.isOwner ? [...permissions, '*'] : permissions;
    if (!effective.includes('*') && !hasPermission(effective, 'employees.manage')) {
      throw new ForbiddenException('Salary tracking requires employees.manage');
    }
    return membership;
  }

  private validatePeriodKey(periodType: string, periodKey: string): void {
    const ok =
      periodType === 'MONTHLY'
        ? /^\d{4}-\d{2}$/.test(periodKey)
        : /^\d{4}-\d{2}-\d{2}$/.test(periodKey);
    if (!ok) {
      throw new BadRequestException(
        periodType === 'MONTHLY'
          ? 'Monthly periodKey must be YYYY-MM'
          : 'Daily periodKey must be YYYY-MM-DD',
      );
    }
  }

  async listRecords(userId: string, businessId: string, query: SalaryRecordQueryDto) {
    await this.requireManage(userId, businessId);
    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 20, 100);

    const rows = await this.prisma.salaryRecord.findMany({
      where: {
        businessId,
        ...(query.employeeId ? { employeeId: query.employeeId } : {}),
        ...(query.periodType ? { periodType: query.periodType } : {}),
        ...(query.periodKey ? { periodKey: query.periodKey } : {}),
      },
      include: RECORD_INCLUDE,
      orderBy: [{ periodKey: 'desc' }, { createdAt: 'desc' }],
    });

    let items = rows.map(recordToDto);
    if (query.status && query.status !== 'all') {
      items = items.filter((i) => i.status === query.status);
    }
    const total = items.length;
    const start = (page - 1) * pageSize;
    return {
      items: items.slice(start, start + pageSize),
      total,
      page,
      pageSize,
      summary: {
        amountDue: items.reduce((a, i) => a + i.amountDue, 0),
        amountPaid: items.reduce((a, i) => a + i.amountPaid, 0),
        outstanding: items.reduce((a, i) => a + i.remaining, 0),
      },
    };
  }

  async getEmployeeSalary(userId: string, businessId: string, employeeId: string) {
    await this.requireManage(userId, businessId);
    const employee = await this.prisma.employee.findFirst({
      where: { businessId, id: employeeId },
      select: {
        id: true,
        fullName: true,
        employeeCode: true,
        salaryType: true,
        salaryAmount: true,
      },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    const records = await this.prisma.salaryRecord.findMany({
      where: { businessId, employeeId },
      include: RECORD_INCLUDE,
      orderBy: { periodKey: 'desc' },
    });
    return {
      employee: {
        id: employee.id,
        fullName: employee.fullName,
        employeeCode: employee.employeeCode,
        salaryType: employee.salaryType ?? undefined,
        salaryAmount: employee.salaryAmount === null ? undefined : num(employee.salaryAmount),
      },
      records: records.map(recordToDto),
    };
  }

  async setSalaryTerms(
    userId: string,
    businessId: string,
    employeeId: string,
    dto: SalaryTermsDto,
  ) {
    await this.requireManage(userId, businessId);
    const employee = await this.prisma.employee.findFirst({
      where: { businessId, id: employeeId },
      select: { id: true },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    if (dto.salaryType && dto.salaryAmount === undefined) {
      // Type without amount is allowed only when clearing.
      if (dto.salaryType !== null) {
        throw new BadRequestException('salaryAmount is required when setting salaryType');
      }
    }
    await this.prisma.employee.update({
      where: { businessId_id: { businessId, id: employeeId } },
      data: {
        ...(dto.salaryType !== undefined ? { salaryType: dto.salaryType } : {}),
        ...(dto.salaryAmount !== undefined
          ? { salaryAmount: dto.salaryAmount === null ? null : dec(dto.salaryAmount) }
          : {}),
      },
    });
    return this.getEmployeeSalary(userId, businessId, employeeId);
  }

  /**
   * Create (or adjust before any payment) the salary obligation for one
   * period. Idempotent per employee+period — replaying the same periodKey
   * never creates a second expense.
   */
  async upsertRecord(
    userId: string,
    businessId: string,
    employeeId: string,
    dto: UpsertSalaryRecordDto,
  ) {
    const membership = await this.requireManage(userId, businessId);
    this.validatePeriodKey(dto.periodType, dto.periodKey);

    const employee = await this.prisma.employee.findFirst({
      where: { businessId, id: employeeId },
      select: { id: true, salaryType: true, salaryAmount: true },
    });
    if (!employee) throw new NotFoundException('Employee not found');

    const amountDue =
      dto.amountDue !== undefined
        ? dec(dto.amountDue)
        : employee.salaryAmount !== null
          ? dec(employee.salaryAmount)
          : null;
    if (amountDue === null || amountDue.lte(0)) {
      throw new BadRequestException(
        'amountDue is required — the employee has no agreed salary amount',
      );
    }

    const existing = await this.prisma.salaryRecord.findUnique({
      where: {
        businessId_employeeId_periodKey: {
          businessId,
          employeeId,
          periodKey: dto.periodKey,
        },
      },
      include: RECORD_INCLUDE,
    });
    if (existing) {
      // Already paid (fully or partially): the obligation is locked — the
      // amount can only change before the first payment.
      if (dec(existing.amountPaid).gt(0)) {
        throw new ConflictException(
          'Salary for this period already has payments — the amount cannot change',
        );
      }
      const updated = await this.prisma.salaryRecord.update({
        where: { businessId_id: { businessId, id: existing.id } },
        data: {
          periodType: dto.periodType,
          amountDue,
        },
        include: RECORD_INCLUDE,
      });
      return recordToDto(updated);
    }

    const created = await this.prisma.salaryRecord.create({
      data: {
        businessId,
        employeeId,
        periodType: dto.periodType,
        periodKey: dto.periodKey,
        amountDue,
        currency: 'ETB',
        createdByMembershipId: membership.membershipId,
      },
      include: RECORD_INCLUDE,
    });
    return recordToDto(created);
  }

  /**
   * Record a full or partial salary payment. Runs in a transaction with a
   * row lock: amountPaid is incremented atomically and can never exceed
   * amountDue — partial payments reduce the balance without creating a new
   * salary expense, and the remaining balance can be paid later.
   */
  async recordPayment(
    userId: string,
    businessId: string,
    recordId: string,
    dto: RecordSalaryPaymentDto,
  ) {
    const membership = await this.requireManage(userId, businessId);
    const amount = dec(dto.amount);
    if (amount.lte(0)) throw new BadRequestException('Payment amount must be positive');

    return this.prisma.$transaction(async (tx) => {
      // Lock the salary record row so concurrent payments serialize.
      const rows = await tx.$queryRaw<
        { id: string; amountDue: Prisma.Decimal; amountPaid: Prisma.Decimal }[]
      >`
        SELECT "id", "amountDue", "amountPaid"
        FROM "SalaryRecord"
        WHERE "businessId" = ${businessId}::uuid AND "id" = ${recordId}::uuid
        FOR UPDATE`;
      const record = rows[0];
      if (!record) throw new NotFoundException('Salary record not found');

      const remaining = dec(record.amountDue).minus(dec(record.amountPaid));
      if (amount.gt(remaining)) {
        throw new BadRequestException(
          `Payment ${num(amount)} exceeds the outstanding balance ${num(remaining)}`,
        );
      }

      const payment = await tx.salaryPayment.create({
        data: {
          businessId,
          salaryRecordId: recordId,
          amount,
          paidAt: dto.paidAt ? new Date(dto.paidAt) : new Date(),
          method: dto.method ?? 'CASH',
          reference: dto.reference ?? null,
          notes: dto.notes ?? null,
          recordedByMembershipId: membership.membershipId,
        },
      });
      await tx.salaryRecord.update({
        where: { businessId_id: { businessId, id: recordId } },
        data: { amountPaid: { increment: amount } },
      });
      return {
        payment: {
          id: payment.id,
          amount: num(payment.amount),
          paidAt: payment.paidAt.toISOString(),
          method: payment.method,
        },
        amountPaid: num(dec(record.amountPaid).plus(amount)),
        amountDue: num(record.amountDue),
        remaining: num(remaining.minus(amount)),
        status: periodStatus(dec(record.amountDue), dec(record.amountPaid).plus(amount)),
      };
    });
  }
}
