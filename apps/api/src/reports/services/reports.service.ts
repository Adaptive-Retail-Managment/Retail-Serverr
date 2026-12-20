import { Injectable, ForbiddenException, NotFoundException } from '@nestjs/common';
import { MembershipService } from '../../business/services/membership.service';
import { PrismaService } from '../../database/prisma.service';

/**
 * Base service for all report operations.
 * Handles authorization, business/branch access validation, and common reporting utilities.
 *
 * NOTE: Permission-based authorization uses the seeded platform permissions:
 * - reports.view: Permission to view business-level reports (BUSINESS scope)
 * - reports.branch: Permission to view branch-scoped reports (BRANCH scope)
 *
 * The permission guard enforces these permissions based on the user's role in the business.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly membershipService: MembershipService,
  ) {}

  /**
   * Validates that the user has access to the business and returns the business context.
   * @throws ForbiddenException if user has no access
   * @throws NotFoundException if business does not exist
   */
  async validateBusinessAccess(userId: string, businessId: string) {
    return await this.membershipService.validateBusinessAccess(userId, businessId);
  }

  /**
   * Validates that the user has access to the specified branch.
   * If branchId is null, returns true (user can access all branches).
   * @throws ForbiddenException if user has no access to the branch
   * @throws NotFoundException if branch does not exist
   */
  async validateBranchAccess(userId: string, businessId: string, branchId: string | null) {
    if (!branchId) {
      // No branch filter - user can access all branches they have access to
      return;
    }

    await this.membershipService.validateBranchAccess(userId, businessId, branchId);
  }

  /**
   * Validates that the user has access to the specified branch and that it's in the accessible branches list.
   * This is used when branchId is provided as a query parameter to ensure the user can't bypass branch access.
   */
  // Synchronous on purpose: callers invoke it without `await`, so an async
  // signature would turn the ForbiddenException into an unhandled rejection
  // and silently bypass branch filtering.
  validateBranchInAccessibleList(branchId: string | null, accessibleBranchIds: string[]) {
    if (!branchId) {
      return;
    }

    if (!accessibleBranchIds.includes(branchId)) {
      throw new ForbiddenException('Access denied to this branch');
    }
  }

  /**
   * Gets the list of branches the user has access to.
   * If the user has no branch assignments, returns all active branches.
   *
   * @param userId - The user ID
   * @param businessId - The business ID
   * @returns Array of accessible branch IDs
   */
  async getAccessibleBranchIds(userId: string, businessId: string): Promise<string[]> {
    const branches = await this.membershipService.getAccessibleBranches(userId, businessId);
    return branches.map((b) => b.id);
  }

  /**
   * Checks if a branch is active.
   * @throws NotFoundException if branch does not exist
   * @throws ForbiddenException if branch is not active
   */
  async validateBranchActive(businessId: string, branchId: string) {
    const branch = await this.prisma.branch.findUnique({
      where: { businessId_id: { businessId, id: branchId } },
      select: { isActive: true },
    });

    if (!branch) {
      throw new NotFoundException('Branch not found');
    }

    if (!branch.isActive) {
      throw new ForbiddenException('Branch is not active');
    }
  }

  /**
   * Gets the business configuration (currency, timezone).
   * @throws NotFoundException if business does not exist
   */
  async getBusinessConfig(businessId: string) {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: {
        defaultCurrency: true,
        timezone: true,
      },
    });

    if (!business) {
      throw new NotFoundException('Business not found');
    }

    return {
      currency: business.defaultCurrency,
      timezone: business.timezone,
    };
  }

  /**
   * Builds a Prisma where clause for business filtering.
   * If branchId is provided, includes branch filter.
   * If branchId is null and user has branch assignments, filters to assigned branches.
   * If branchId is null and user has no assignments, returns business-level filter only.
   *
   * @param businessId - The business ID
   * @param branchId - Optional branch ID filter
   * @param accessibleBranchIds - List of branch IDs the user can access
   * @returns Prisma where clause
   */
  buildWhereClause(
    businessId: string,
    branchId: string | null,
    accessibleBranchIds: string[],
  ): Record<string, unknown> {
    const where: Record<string, unknown> = { businessId };

    if (branchId) {
      // Specific branch filter
      where.branchId = branchId;
    } else if (accessibleBranchIds.length > 0) {
      // Filter to accessible branches only
      where.branchId = { in: accessibleBranchIds };
    }
    // else: no branch filter (user can access all branches)

    return where;
  }

  /**
   * Calculates pagination metadata.
   */
  calculatePaginationMeta(page: number, limit: number, total: number) {
    const totalPages = Math.ceil(total / limit);
    return {
      page,
      limit,
      total,
      totalPages,
      hasNext: page < totalPages,
      hasPrevious: page > 1,
    };
  }

  /**
   * Parses a date string (ISO 8601) and returns a Date object at midnight UTC.
   */
  parseDate(dateString: string): Date {
    const date = new Date(dateString);
    if (isNaN(date.getTime())) {
      throw new Error(`Invalid date: ${dateString}`);
    }
    // Set to midnight UTC to avoid timezone issues
    date.setUTCHours(0, 0, 0, 0);
    return date;
  }

  /**
   * Creates report metadata.
   */
  createReportMetadata(currency: string, timezone: string, hasData: boolean) {
    return {
      generatedAt: new Date().toISOString(),
      currency,
      timezone,
      hasData,
    };
  }

  // ---------------------------------------------------------------------------
  // Inventory Reports
  // ---------------------------------------------------------------------------

  /**
   * Gets stock balance report for the business.
   * Joins StockBalance with ProductVariant, Product, and Branch.
   */
  async getStockBalanceReport(
    businessId: string,
    branchId: string | null,
    accessibleBranchIds: string[],
  ) {
    // Validate that the branch is in the accessible list if provided
    this.validateBranchInAccessibleList(branchId, accessibleBranchIds);

    const where = this.buildWhereClause(businessId, branchId, accessibleBranchIds);

    const stockBalances = await this.prisma.stockBalance.findMany({
      where,
      include: {
        branch: {
          select: {
            id: true,
            name: true,
            code: true,
          },
        },
        variant: {
          select: {
            id: true,
            sku: true,
            name: true,
            product: {
              select: {
                id: true,
                sku: true,
                name: true,
              },
            },
          },
        },
      },
      orderBy: [
        { branch: { name: 'asc' } },
        { variant: { product: { name: 'asc' } } },
        { variant: { name: 'asc' } },
      ],
    });

    return stockBalances.map((sb) => ({
      branchId: sb.branch.id,
      branchName: sb.branch.name,
      branchCode: sb.branch.code,
      variantId: sb.variant.id,
      variantSku: sb.variant.sku,
      variantName: sb.variant.name,
      productId: sb.variant.product.id,
      productSku: sb.variant.product.sku,
      productName: sb.variant.product.name,
      quantityOnHand: Number(sb.quantityOnHand),
      quantityReserved: Number(sb.quantityReserved),
      quantityInTransit: Number(sb.quantityInTransit),
      availableQuantity: Number(sb.quantityOnHand) - Number(sb.quantityReserved),
      lastMovementAt: sb.lastMovementAt?.toISOString(),
    }));
  }

  /**
   * Gets low stock report for the business.
   * Joins StockBalance with MinStockSetting to find items below minimum quantity.
   */
  async getLowStockReport(
    businessId: string,
    branchId: string | null,
    accessibleBranchIds: string[],
  ) {
    // Validate that the branch is in the accessible list if provided
    this.validateBranchInAccessibleList(branchId, accessibleBranchIds);

    const where = this.buildWhereClause(businessId, branchId, accessibleBranchIds);

    // Get stock balances
    const stockBalances = await this.prisma.stockBalance.findMany({
      where,
      include: {
        branch: {
          select: {
            id: true,
            name: true,
            code: true,
          },
        },
        variant: {
          select: {
            id: true,
            sku: true,
            name: true,
            product: {
              select: {
                id: true,
                sku: true,
                name: true,
              },
            },
          },
        },
      },
    });

    // Get min stock settings for the same scope
    const minStockWhere = this.buildWhereClause(businessId, branchId, accessibleBranchIds);
    const minStockSettings = await this.prisma.minStockSetting.findMany({
      where: minStockWhere,
      select: {
        branchId: true,
        variantId: true,
        minQuantity: true,
        reorderPoint: true,
        reorderQuantity: true,
      },
    });

    // Create a map of (branchId, variantId) -> min stock setting
    const minStockMap = new Map<string, (typeof minStockSettings)[0]>();
    for (const setting of minStockSettings) {
      const key = `${setting.branchId}_${setting.variantId}`;
      minStockMap.set(key, setting);
    }

    // Filter and transform stock balances
    const lowStockItems = stockBalances
      .filter((sb) => {
        const key = `${sb.branchId}_${sb.variantId}`;
        const setting = minStockMap.get(key);
        if (!setting) return false; // No min stock setting defined
        return Number(sb.quantityOnHand) < Number(setting.minQuantity);
      })
      .map((sb) => {
        const key = `${sb.branchId}_${sb.variantId}`;
        const setting = minStockMap.get(key)!;
        const currentQuantity = Number(sb.quantityOnHand);
        return {
          branchId: sb.branch.id,
          branchName: sb.branch.name,
          branchCode: sb.branch.code,
          variantId: sb.variant.id,
          variantSku: sb.variant.sku,
          variantName: sb.variant.name,
          productId: sb.variant.product.id,
          productSku: sb.variant.product.sku,
          productName: sb.variant.product.name,
          currentQuantity,
          minQuantity: Number(setting.minQuantity),
          quantityBelowMin: Number(setting.minQuantity) - currentQuantity,
          reorderPoint: setting.reorderPoint ? Number(setting.reorderPoint) : undefined,
          reorderQuantity: setting.reorderQuantity ? Number(setting.reorderQuantity) : undefined,
        };
      });

    return lowStockItems;
  }

  /**
   * Gets stock movement history report for the business.
   * Filters by date range if provided.
   */
  async getStockMovementReport(
    businessId: string,
    branchId: string | null,
    accessibleBranchIds: string[],
    startDate: Date | null,
    endDate: Date | null,
  ) {
    // Validate that the branch is in the accessible list if provided
    this.validateBranchInAccessibleList(branchId, accessibleBranchIds);

    const where = this.buildWhereClause(businessId, branchId, accessibleBranchIds);

    // Add date range filter if provided
    if (startDate && endDate) {
      (where as Record<string, unknown>).occurredAt = {
        gte: startDate,
        lte: endDate,
      };
    }

    const stockMovements = await this.prisma.stockMovement.findMany({
      where,
      include: {
        branch: {
          select: {
            id: true,
            name: true,
            code: true,
          },
        },
        variant: {
          select: {
            id: true,
            sku: true,
            name: true,
            product: {
              select: {
                id: true,
                sku: true,
                name: true,
              },
            },
          },
        },
      },
      orderBy: { occurredAt: 'desc' },
    });

    return stockMovements.map((sm) => ({
      id: sm.id,
      branchId: sm.branch.id,
      branchName: sm.branch.name,
      branchCode: sm.branch.code,
      variantId: sm.variant.id,
      variantSku: sm.variant.sku,
      variantName: sm.variant.name,
      productId: sm.variant.product.id,
      productSku: sm.variant.product.sku,
      productName: sm.variant.product.name,
      type: sm.type,
      quantityDelta: Number(sm.quantityDelta),
      unitCost: sm.unitCost ? Number(sm.unitCost) : undefined,
      totalCost: sm.totalCost ? Number(sm.totalCost) : undefined,
      currency: sm.currency,
      referenceType: sm.referenceType,
      referenceId: sm.referenceId,
      reason: sm.reason,
      occurredAt: sm.occurredAt.toISOString(),
      recordedAt: sm.recordedAt.toISOString(),
    }));
  }

  /**
   * Gets inventory valuation report for the business.
   * Uses InventoryValuationSnapshot table.
   * Returns empty results if no valuation snapshots exist.
   */
  async getInventoryValuationReport(
    businessId: string,
    branchId: string | null,
    accessibleBranchIds: string[],
    asOfDate: Date | null,
  ) {
    // Validate that the branch is in the accessible list if provided
    this.validateBranchInAccessibleList(branchId, accessibleBranchIds);

    const where = this.buildWhereClause(businessId, branchId, accessibleBranchIds);

    // Add asOfDate filter if provided
    if (asOfDate) {
      (where as Record<string, unknown>).asOfDate = asOfDate;
    }

    const valuations = await this.prisma.inventoryValuationSnapshot.findMany({
      where,
      include: {
        branch: {
          select: {
            id: true,
            name: true,
            code: true,
          },
        },
        variant: {
          select: {
            id: true,
            sku: true,
            name: true,
            product: {
              select: {
                id: true,
                sku: true,
                name: true,
              },
            },
          },
        },
      },
      orderBy: { asOfDate: 'desc' },
    });

    const items = valuations.map(
      (
        iv,
      ): {
        branchId: string;
        branchName: string;
        branchCode: string;
        variantId: string;
        variantSku: string;
        variantName: string;
        productId: string;
        productSku: string;
        productName: string;
        asOfDate: string;
        quantity: number;
        unitCost: number;
        totalValue: number;
        currency: string;
        method: string;
      } => ({
        branchId: iv.branch.id,
        branchName: iv.branch.name,
        branchCode: iv.branch.code,
        variantId: iv.variant.id,
        variantSku: iv.variant.sku,
        variantName: iv.variant.name,
        productId: iv.variant.product.id,
        productSku: iv.variant.product.sku,
        productName: iv.variant.product.name,
        asOfDate: iv.asOfDate.toISOString().split('T')[0] as string,
        quantity: Number(iv.quantity),
        unitCost: Number(iv.unitCost),
        totalValue: Number(iv.totalValue),
        currency: iv.currency,
        method: iv.method,
      }),
    );

    const totalValue = items.reduce((sum, item) => sum + item.totalValue, 0);

    return { items, totalValue };
  }
}
