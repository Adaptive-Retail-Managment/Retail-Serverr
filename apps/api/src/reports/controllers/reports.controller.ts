import { BadRequestException, Controller, Get, Param, Query, UseGuards, Req } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { BusinessAccessGuard } from '../../business/guards/business-access.guard';
import { PermissionGuard } from '../../business/guards/permission.guard';
import { RequireAnyPermissions } from '../../business/decorators/require-permissions.decorator';
import { ReportsService } from '../services/reports.service';
import { BranchFilterQueryDto } from '../dto/query/branch-filter.dto';
import {
  ReportMetaQueryDto,
  StockMovementQueryDto,
  ValuationQueryDto,
} from '../dto/query/report-query.dto';
import { ReportMetadataDto } from '../dto/response/common.dto';
import {
  StockBalanceReportResponseDto,
  LowStockReportResponseDto,
  StockMovementReportResponseDto,
  InventoryValuationReportResponseDto,
} from '../dto/response/inventory.dto';

interface AuthenticatedRequest {
  user: { userId: string };
}

/**
 * Base controller for all report endpoints.
 * Demonstrates the authorization pattern that all report controllers should follow.
 *
 * NOTE: Permission-based authorization uses the seeded platform permissions:
 * - reports.view: Permission to view business-wide reports (BUSINESS scope, OWNER)
 * - reports.branch: Permission to view branch-scoped reports (BRANCH scope, MANAGER)
 *
 * Report data is branch-filtered server-side via getAccessibleBranchIds —
 * the permission only gates entry; actual rows are limited to branches the
 * user can access. CASHIER/SELLER hold neither permission and receive 403.
 *
 * Permission Mapping:
 * - All report endpoints use: reports.view OR reports.branch
 *   (mirrors the client nav gate in apps/web features/shell/nav.ts)
 *
 * BranchAccessGuard is only used on endpoints that have branchId in their route parameters.
 * The permission alone does not grant access to branches; the guard validates actual branch assignments.
 */
@ApiTags('Reports')
@ApiBearerAuth()
@Controller('api/v1/businesses/:businessId/reports')
@UseGuards(BusinessAccessGuard, PermissionGuard)
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  /**
   * Health check endpoint for the reports module.
   * This endpoint returns the business configuration to verify access.
   */
  @Get('health')
  @ApiOperation({
    summary: 'Reports module health check',
    description: 'Returns business configuration to verify access to reports module',
  })
  @RequireAnyPermissions('reports.view', 'reports.branch')
  async health(
    @Param('businessId') businessId: string,
    @Req() _req: AuthenticatedRequest,
  ): Promise<{ businessId: string; currency: string; timezone: string }> {
    const config = await this.reportsService.getBusinessConfig(businessId);
    return {
      businessId,
      currency: config.currency,
      timezone: config.timezone,
    };
  }

  /**
   * Base endpoint demonstrating the authorization pattern.
   * This endpoint validates authorization and returns metadata.
   * Report controllers will follow this pattern for their specific endpoints.
   */
  @Get('meta')
  @ApiOperation({
    summary: 'Get report metadata',
    description: 'Returns report metadata including currency, timezone, and generated timestamp',
  })
  @RequireAnyPermissions('reports.view', 'reports.branch')
  async getReportMetadata(
    @Param('businessId') businessId: string,
    @Query() query: ReportMetaQueryDto,
    @Req() _req: AuthenticatedRequest,
  ): Promise<ReportMetadataDto> {
    // Validate date range
    this.reportsService.parseDate(query.startDate);
    this.reportsService.parseDate(query.endDate);

    // Get business config
    const config = await this.reportsService.getBusinessConfig(businessId);

    // Return metadata (hasData will be determined by specific report endpoints)
    return this.reportsService.createReportMetadata(config.currency, config.timezone, false);
  }

  // ---------------------------------------------------------------------------
  // Inventory Reports
  // ---------------------------------------------------------------------------

  /**
   * Stock balance report endpoint.
   * Returns current stock levels across branches.
   * Uses reports.view or reports.branch (branch rows filtered server-side).
   */
  @Get('inventory/stock-balance')
  @ApiOperation({
    summary: 'Stock balance report',
    description: 'Returns current stock levels across branches',
  })
  @RequireAnyPermissions('reports.view', 'reports.branch')
  async getStockBalanceReport(
    @Param('businessId') businessId: string,
    @Query() branchFilter: BranchFilterQueryDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<StockBalanceReportResponseDto> {
    const config = await this.reportsService.getBusinessConfig(businessId);
    const accessibleBranchIds = await this.reportsService.getAccessibleBranchIds(
      req.user.userId,
      businessId,
    );
    const data = await this.reportsService.getStockBalanceReport(
      businessId,
      branchFilter.branchId || null,
      accessibleBranchIds,
    );
    return {
      ...this.reportsService.createReportMetadata(
        config.currency,
        config.timezone,
        data.length > 0,
      ),
      data,
    };
  }

  /**
   * Low stock report endpoint.
   * Returns items below their minimum stock threshold.
   * Uses reports.view or reports.branch (branch rows filtered server-side).
   */
  @Get('inventory/low-stock')
  @ApiOperation({
    summary: 'Low stock report',
    description: 'Returns items below their minimum stock threshold',
  })
  @RequireAnyPermissions('reports.view', 'reports.branch')
  async getLowStockReport(
    @Param('businessId') businessId: string,
    @Query() branchFilter: BranchFilterQueryDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<LowStockReportResponseDto> {
    const config = await this.reportsService.getBusinessConfig(businessId);
    const accessibleBranchIds = await this.reportsService.getAccessibleBranchIds(
      req.user.userId,
      businessId,
    );
    const data = await this.reportsService.getLowStockReport(
      businessId,
      branchFilter.branchId || null,
      accessibleBranchIds,
    );
    return {
      ...this.reportsService.createReportMetadata(
        config.currency,
        config.timezone,
        data.length > 0,
      ),
      data,
    };
  }

  /**
   * Stock movement history report endpoint.
   * Returns stock movement history with optional date range filter.
   * Uses reports.view or reports.branch (branch rows filtered server-side).
   */
  @Get('inventory/stock-movements')
  @ApiOperation({
    summary: 'Stock movement history report',
    description: 'Returns stock movement history with optional date range filter',
  })
  @RequireAnyPermissions('reports.view', 'reports.branch')
  async getStockMovementReport(
    @Param('businessId') businessId: string,
    @Query() query: StockMovementQueryDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<StockMovementReportResponseDto> {
    if ((query.startDate == null) !== (query.endDate == null)) {
      throw new BadRequestException('startDate and endDate must be provided together');
    }
    const config = await this.reportsService.getBusinessConfig(businessId);
    const accessibleBranchIds = await this.reportsService.getAccessibleBranchIds(
      req.user.userId,
      businessId,
    );
    const startDate = query.startDate ? this.reportsService.parseDate(query.startDate) : null;
    const endDate = query.endDate ? this.reportsService.parseDate(query.endDate) : null;
    const data = await this.reportsService.getStockMovementReport(
      businessId,
      query.branchId || null,
      accessibleBranchIds,
      startDate,
      endDate,
    );
    return {
      ...this.reportsService.createReportMetadata(
        config.currency,
        config.timezone,
        data.length > 0,
      ),
      data,
    };
  }

  /**
   * Inventory valuation report endpoint.
   * Returns inventory valuation snapshots.
   * Uses reports.view or reports.branch (branch rows filtered server-side).
   * Returns empty results if no valuation snapshots exist.
   */
  @Get('inventory/valuation')
  @ApiOperation({
    summary: 'Inventory valuation report',
    description:
      'Returns inventory valuation snapshots. Returns empty results if no valuation snapshots exist.',
  })
  @RequireAnyPermissions('reports.view', 'reports.branch')
  async getInventoryValuationReport(
    @Param('businessId') businessId: string,
    @Query() query: ValuationQueryDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<InventoryValuationReportResponseDto> {
    const config = await this.reportsService.getBusinessConfig(businessId);
    const accessibleBranchIds = await this.reportsService.getAccessibleBranchIds(
      req.user.userId,
      businessId,
    );
    const asOfDate = query.asOfDate ? this.reportsService.parseDate(query.asOfDate) : null;
    const { items, totalValue } = await this.reportsService.getInventoryValuationReport(
      businessId,
      query.branchId || null,
      accessibleBranchIds,
      asOfDate,
    );
    return {
      ...this.reportsService.createReportMetadata(
        config.currency,
        config.timezone,
        items.length > 0,
      ),
      data: items,
      totalValue,
    };
  }
}
