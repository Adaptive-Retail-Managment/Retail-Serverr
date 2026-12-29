import { userName } from '../../common/user-name';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { MembershipService } from '../../business/services/membership.service';
import { hasPermission } from '../../business/permission-policy';
import type { CreateExpenseDto, ExpenseQueryDto, UpdateExpenseDto } from '../dto/finance.dto';

const dec = (v: Prisma.Decimal | number | string) => new Prisma.Decimal(v);
const num = (v: Prisma.Decimal | number | null | undefined) =>
  v === null || v === undefined ? 0 : Number(v);

function expenseToDto(e: {
  id: string;
  businessId: string;
  branchId: string | null;
  title: string;
  category: string;
  amount: Prisma.Decimal;
  currency: string;
  expenseDate: Date;
  paymentMethod: string;
  description: string | null;
  status: string;
  branch?: { id: string; name: string } | null;
  recordedBy?: { user: { firstName: string; lastName: string } } | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: e.id,
    businessId: e.businessId,
    branchId: e.branchId ?? undefined,
    branchName: e.branch?.name,
    title: e.title,
    category: e.category,
    amount: num(e.amount),
    currency: e.currency,
    expenseDate: e.expenseDate.toISOString().slice(0, 10),
    paymentMethod: e.paymentMethod,
    description: e.description ?? undefined,
    status: e.status === 'VOIDED' ? 'voided' : 'active',
    recordedBy: e.recordedBy ? userName(e.recordedBy.user) : undefined,
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  };
}

const EXPENSE_INCLUDE = {
  branch: { select: { id: true, name: true } },
  recordedBy: { select: { user: { select: { firstName: true, lastName: true } } } },
} as const;

/**
 * Operating-expense management. Requires the `expenses.manage` permission
 * (OWNER only in the seeded role model) — managers and cashiers have no
 * financial-administration access. Every query is tenant-scoped by
 * businessId and branch writes are validated against branch access.
 */
@Injectable()
export class ExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly membershipService: MembershipService,
  ) {}

  private async requireManage(userId: string, businessId: string) {
    const membership = await this.membershipService.validateBusinessAccess(userId, businessId);
    const permissions = await this.membershipService.getUserPermissions(userId, businessId);
    const effective = membership.isOwner ? [...permissions, '*'] : permissions;
    if (!effective.includes('*') && !hasPermission(effective, 'expenses.manage')) {
      throw new ForbiddenException('expenses.manage permission required');
    }
    return membership;
  }

  private async assertBranch(userId: string, businessId: string, branchId?: string | null) {
    if (!branchId) return;
    await this.membershipService.validateBranchAccess(userId, businessId, branchId);
  }

  async list(userId: string, businessId: string, query: ExpenseQueryDto) {
    await this.requireManage(userId, businessId);
    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 20, 100);

    const where: Prisma.ExpenseWhereInput = {
      businessId,
      ...(query.branchId ? { branchId: query.branchId } : {}),
      ...(query.category ? { category: query.category } : {}),
      ...(query.status && query.status !== 'all' ? { status: query.status } : {}),
      ...(query.q
        ? {
            OR: [
              { title: { contains: query.q, mode: 'insensitive' } },
              { description: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(query.from || query.to
        ? {
            expenseDate: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };

    const [rows, total, agg] = await Promise.all([
      this.prisma.expense.findMany({
        where,
        include: EXPENSE_INCLUDE,
        orderBy: { expenseDate: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.expense.count({ where }),
      this.prisma.expense.aggregate({
        where: { ...where, status: 'ACTIVE' },
        _sum: { amount: true },
      }),
    ]);

    return {
      items: rows.map(expenseToDto),
      total,
      page,
      pageSize,
      totalAmount: num(agg._sum.amount),
    };
  }

  async get(userId: string, businessId: string, expenseId: string) {
    await this.requireManage(userId, businessId);
    const e = await this.prisma.expense.findFirst({
      where: { businessId, id: expenseId },
      include: EXPENSE_INCLUDE,
    });
    if (!e) throw new NotFoundException('Expense not found');
    return expenseToDto(e);
  }

  async create(userId: string, businessId: string, dto: CreateExpenseDto) {
    const membership = await this.requireManage(userId, businessId);
    await this.assertBranch(userId, businessId, dto.branchId);

    const currency = (
      await this.prisma.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { defaultCurrency: true },
      })
    ).defaultCurrency;

    const e = await this.prisma.expense.create({
      data: {
        businessId,
        branchId: dto.branchId ?? null,
        title: dto.title.trim(),
        category: dto.category,
        amount: dec(dto.amount),
        currency,
        expenseDate: new Date(dto.expenseDate),
        paymentMethod: dto.paymentMethod ?? 'CASH',
        description: dto.description ?? null,
        recordedByMembershipId: membership.membershipId,
      },
      include: EXPENSE_INCLUDE,
    });
    return expenseToDto(e);
  }

  async update(userId: string, businessId: string, expenseId: string, dto: UpdateExpenseDto) {
    await this.requireManage(userId, businessId);
    const existing = await this.prisma.expense.findFirst({
      where: { businessId, id: expenseId },
      select: { id: true, status: true, branchId: true },
    });
    if (!existing) throw new NotFoundException('Expense not found');
    if (existing.status === 'VOIDED') {
      throw new BadRequestException('Voided expenses cannot be edited');
    }
    const nextBranch = dto.branchId === undefined ? existing.branchId : dto.branchId;
    await this.assertBranch(userId, businessId, nextBranch);

    const e = await this.prisma.expense.update({
      where: { businessId_id: { businessId, id: expenseId } },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        ...(dto.amount !== undefined ? { amount: dec(dto.amount) } : {}),
        ...(dto.expenseDate !== undefined ? { expenseDate: new Date(dto.expenseDate) } : {}),
        ...(dto.paymentMethod !== undefined ? { paymentMethod: dto.paymentMethod } : {}),
        ...(dto.branchId !== undefined ? { branchId: dto.branchId } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
      },
      include: EXPENSE_INCLUDE,
    });
    return expenseToDto(e);
  }

  /** Void instead of delete — keeps the audit trail intact. */
  async void(userId: string, businessId: string, expenseId: string) {
    await this.requireManage(userId, businessId);
    const existing = await this.prisma.expense.findFirst({
      where: { businessId, id: expenseId },
      select: { id: true, status: true },
    });
    if (!existing) throw new NotFoundException('Expense not found');
    if (existing.status === 'VOIDED') return this.get(userId, businessId, expenseId);
    const e = await this.prisma.expense.update({
      where: { businessId_id: { businessId, id: expenseId } },
      data: { status: 'VOIDED' },
      include: EXPENSE_INCLUDE,
    });
    return expenseToDto(e);
  }
}
