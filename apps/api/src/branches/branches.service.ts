import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { MembershipService } from '../business/services/membership.service';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { CreateBranchDto, UpdateBranchDto, BranchDto, BranchDetailDto } from './dto';
import { Branch } from '@prisma/client';

@Injectable()
export class BranchesService {
  private readonly logger = new Logger(BranchesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly membershipService: MembershipService,
    private readonly entitlementsService: EntitlementsService,
  ) {}

  /**
   * List all branches for a business that the user has access to.
   * OWNER sees all branches (active and inactive).
   * MANAGER/CASHIER see only their assigned branches.
   */
  async listBranches(userId: string, businessId: string): Promise<BranchDto[]> {
    await this.membershipService.validateBusinessAccess(userId, businessId);

    const branches = await this.prisma.branch.findMany({
      where: { businessId },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });

    return branches.map(this.mapToDto);
  }

  /**
   * Get a single branch by ID with detailed statistics.
   * Validates user has access to the branch.
   */
  async getBranch(userId: string, businessId: string, branchId: string): Promise<BranchDetailDto> {
    await this.membershipService.validateBranchAccess(userId, businessId, branchId);

    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
    });

    if (!branch) {
      throw new NotFoundException('Branch not found');
    }

    // Get statistics
    const [employeeCount, activeSessions, salesCount, lastSale] = await Promise.all([
      this.prisma.employeeBranchAssignment.count({
        where: { branchId },
      }),
      this.prisma.cashierShift.count({
        where: { branchId, closedAt: null },
      }),
      this.prisma.sale.count({
        where: { branchId },
      }),
      this.prisma.sale.findFirst({
        where: { branchId },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      }),
    ]);

    return {
      ...this.mapToDto(branch),
      employeeCount,
      activeSessions,
      salesCount,
      lastActivityAt: lastSale?.createdAt,
    };
  }

  /**
   * Create a new branch.
   * Only OWNER with ACTIVE membership can create branches.
   * Enforces subscription branch quota.
   */
  async createBranch(userId: string, businessId: string, dto: CreateBranchDto): Promise<BranchDto> {
    // Validate OWNER access
    const membership = await this.membershipService.validateAdminAccess(userId, businessId);
    if (!membership.isOwner) {
      throw new ForbiddenException('Only business owners can create branches');
    }

    // Enforce subscription quota
    await this.entitlementsService.assertBranchQuota(businessId);

    // Check code uniqueness within business
    const existing = await this.prisma.branch.findUnique({
      where: { businessId_code: { businessId, code: dto.code } },
    });

    if (existing) {
      throw new BadRequestException(`Branch code '${dto.code}' already exists in this business`);
    }

    const branch = await this.prisma.branch.create({
      data: {
        businessId,
        name: dto.name,
        code: dto.code,
        addressLine1: dto.addressLine1,
        addressLine2: dto.addressLine2,
        city: dto.city,
        region: dto.region,
        phone: dto.phone,
        isActive: true,
      },
    });

    this.logger.log(`Branch created: ${branch.id} for business ${businessId} by user ${userId}`);

    return this.mapToDto(branch);
  }

  /**
   * Update a branch.
   * Only OWNER with ACTIVE membership can update branches.
   * Cannot change immutable fields (id, businessId, code).
   */
  async updateBranch(
    userId: string,
    businessId: string,
    branchId: string,
    dto: UpdateBranchDto,
  ): Promise<BranchDto> {
    const membership = await this.membershipService.validateAdminAccess(userId, businessId);
    if (!membership.isOwner) {
      throw new ForbiddenException('Only business owners can update branches');
    }
    await this.membershipService.validateBranchAccess(userId, businessId, branchId);

    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
    });

    if (!branch) {
      throw new NotFoundException('Branch not found');
    }

    const updated = await this.prisma.branch.update({
      where: { id: branchId },
      data: {
        name: dto.name,
        addressLine1: dto.addressLine1,
        addressLine2: dto.addressLine2,
        city: dto.city,
        region: dto.region,
        phone: dto.phone,
      },
    });

    this.logger.log(`Branch updated: ${branchId} for business ${businessId} by user ${userId}`);

    return this.mapToDto(updated);
  }

  /**
   * Deactivate a branch.
   * Only OWNER with ACTIVE membership can deactivate branches.
   * Checks for active register sessions before deactivation.
   */
  async deactivateBranch(userId: string, businessId: string, branchId: string): Promise<BranchDto> {
    const membership = await this.membershipService.validateAdminAccess(userId, businessId);
    if (!membership.isOwner) {
      throw new ForbiddenException('Only business owners can deactivate branches');
    }
    await this.membershipService.validateBranchAccess(userId, businessId, branchId);

    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
    });

    if (!branch) {
      throw new NotFoundException('Branch not found');
    }

    if (!branch.isActive) {
      throw new BadRequestException('Branch is already inactive');
    }

    // Check for active register sessions
    const activeSessions = await this.prisma.cashierShift.count({
      where: { branchId, closedAt: null },
    });

    if (activeSessions > 0) {
      throw new BadRequestException(
        `Cannot deactivate branch with ${activeSessions} active register session(s). Close all sessions first.`,
      );
    }

    const deactivated = await this.prisma.branch.update({
      where: { id: branchId },
      data: { isActive: false },
    });

    this.logger.log(`Branch deactivated: ${branchId} for business ${businessId} by user ${userId}`);

    return this.mapToDto(deactivated);
  }

  /**
   * Reactivate a branch.
   * Only OWNER with ACTIVE membership can reactivate branches.
   * Enforces subscription branch quota (excluding the branch being reactivated).
   */
  async reactivateBranch(userId: string, businessId: string, branchId: string): Promise<BranchDto> {
    const membership = await this.membershipService.validateAdminAccess(userId, businessId);
    if (!membership.isOwner) {
      throw new ForbiddenException('Only business owners can reactivate branches');
    }
    await this.membershipService.validateBranchAccess(userId, businessId, branchId);

    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
    });

    if (!branch) {
      throw new NotFoundException('Branch not found');
    }

    if (branch.isActive) {
      throw new BadRequestException('Branch is already active');
    }

    // Enforce subscription quota (exclude this branch from count)
    await this.entitlementsService.assertBranchQuota(businessId, branchId);

    const reactivated = await this.prisma.branch.update({
      where: { id: branchId },
      data: { isActive: true },
    });

    this.logger.log(`Branch reactivated: ${branchId} for business ${businessId} by user ${userId}`);

    return this.mapToDto(reactivated);
  }

  /**
   * Delete a branch.
   * TREATED AS HIGH RISK. Only allowed if the branch has no historical records.
   * If any history exists, offer deactivation instead.
   * Only OWNER with ACTIVE membership can delete branches.
   */
  async deleteBranch(userId: string, businessId: string, branchId: string): Promise<void> {
    const membership = await this.membershipService.validateAdminAccess(userId, businessId);
    if (!membership.isOwner) {
      throw new ForbiddenException('Only business owners can delete branches');
    }
    await this.membershipService.validateBranchAccess(userId, businessId, branchId);

    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
    });

    if (!branch) {
      throw new NotFoundException('Branch not found');
    }

    // Check for any historical records that would prevent deletion
    const [hasSales, hasStockMovements, hasPurchaseOrders, hasEmployeeAssignments, hasExpenses] =
      await Promise.all([
        this.prisma.sale.count({ where: { branchId } }).then((c) => c > 0),
        this.prisma.stockMovement.count({ where: { branchId } }).then((c) => c > 0),
        this.prisma.purchaseOrder.count({ where: { branchId } }).then((c) => c > 0),
        this.prisma.employeeBranchAssignment.count({ where: { branchId } }).then((c) => c > 0),
        this.prisma.expense.count({ where: { branchId } }).then((c) => c > 0),
      ]);

    if (
      hasSales ||
      hasStockMovements ||
      hasPurchaseOrders ||
      hasEmployeeAssignments ||
      hasExpenses
    ) {
      throw new BadRequestException(
        'Cannot delete branch with historical records. Use deactivation instead to preserve history.',
      );
    }

    // Safe to delete
    await this.prisma.branch.delete({
      where: { id: branchId },
    });

    this.logger.log(`Branch deleted: ${branchId} for business ${businessId} by user ${userId}`);
  }

  private mapToDto(branch: Branch): BranchDto {
    return {
      id: branch.id,
      businessId: branch.businessId,
      name: branch.name,
      code: branch.code,
      addressLine1: branch.addressLine1 ?? undefined,
      addressLine2: branch.addressLine2 ?? undefined,
      city: branch.city ?? undefined,
      region: branch.region ?? undefined,
      phone: branch.phone ?? undefined,
      isActive: branch.isActive,
      createdAt: branch.createdAt,
      updatedAt: branch.updatedAt,
      archivedAt: branch.archivedAt ?? undefined,
    };
  }
}
