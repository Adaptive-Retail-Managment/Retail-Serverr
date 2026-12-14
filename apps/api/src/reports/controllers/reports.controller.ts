import { Controller, Get, Param, Query, UseGuards, Req } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { BusinessAccessGuard } from '../../business/guards/business-access.guard';
import { PermissionGuard } from '../../business/guards/permission.guard';
import { RequirePermissions } from '../../business/decorators/require-permissions.decorator';
import { ReportsService } from '../services/reports.service';
import { DateRangeQueryDto } from '../dto/query/date-range.dto';
import { BranchFilterQueryDto } from '../dto/query/branch-filter.dto';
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
 * NOTE: Permission-based authorization uses the existing seeded permissions:
 * - report.view: Permission to view business-level reports (BUSINESS scope)
 * - report.branch: Permission to view branch-level reports (BRANCH scope)
 * - inventory.view: Permission to view inventory reports (BRANCH scope)
 *
 * Permission Mapping:
 * - Business-wide reports use: report.view
 * - Branch-scoped reports use: report.branch
 * - Inventory reports use: inventory.view
 *
 * BranchAccessGuard is only used on endpoints that have branchId in their route parameters.
 * The permission alone does not grant access to branches; the guard validates actual branch assignments.
 */
@ApiTags('Reports')
@ApiBearerAuth()
@Controller('businesses/:businessId/reports')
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
  @RequirePermissions('report.view')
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
  @RequirePermissions('report.view')
  async getReportMetadata(
    @Param('businessId') businessId: string,
    @Query() dateRange: DateRangeQueryDto,
    @Query() _branchFilter: BranchFilterQueryDto,
    @Req() _req: AuthenticatedRequest,
  ): Promise<ReportMetadataDto> {
    // Validate date range
    this.reportsService.parseDate(dateRange.startDate);
    this.reportsService.parseDate(dateRange.endDate);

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
   * Uses inventory.view permission (BRANCH scope).
   */
  @Get('inventory/stock-balance')
  @ApiOperation({
    summary: 'Stock balance report',
    description: 'Returns current stock levels across branches',
  })
  @RequirePermissions('inventory.view')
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
   * Uses inventory.view permission (BRANCH scope).
   */
  @Get('inventory/low-stock')
  @ApiOperation({
    summary: 'Low stock report',
    description: 'Returns items below their minimum stock threshold',
  })
  @RequirePermissions('inventory.view')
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
   * Uses inventory.view permission (BRANCH scope).
   */
  @Get('inventory/stock-movements')
  @ApiOperation({
    summary: 'Stock movement history report',
    description: 'Returns stock movement history with optional date range filter',
  })
  @RequirePermissions('inventory.view')
  async getStockMovementReport(
    @Param('businessId') businessId: string,
    @Query() branchFilter: BranchFilterQueryDto,
    @Query() dateRange: DateRangeQueryDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<StockMovementReportResponseDto> {
    const config = await this.reportsService.getBusinessConfig(businessId);
    const accessibleBranchIds = await this.reportsService.getAccessibleBranchIds(
      req.user.userId,
      businessId,
    );
    const startDate = dateRange ? this.reportsService.parseDate(dateRange.startDate) : null;
    const endDate = dateRange ? this.reportsService.parseDate(dateRange.endDate) : null;
    const data = await this.reportsService.getStockMovementReport(
      businessId,
      branchFilter.branchId || null,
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
   * Uses inventory.view permission (BRANCH scope).
   * Returns empty results if no valuation snapshots exist.
   */
  @Get('inventory/valuation')
  @ApiOperation({
    summary: 'Inventory valuation report',
    description:
      'Returns inventory valuation snapshots. Returns empty results if no valuation snapshots exist.',
  })
  @RequirePermissions('inventory.view')
  async getInventoryValuationReport(
    @Param('businessId') businessId: string,
    @Query() branchFilter: BranchFilterQueryDto,
    @Req() req: AuthenticatedRequest,
    @Query('asOfDate') asOfDateStr?: string,
  ): Promise<InventoryValuationReportResponseDto> {
    const config = await this.reportsService.getBusinessConfig(businessId);
    const accessibleBranchIds = await this.reportsService.getAccessibleBranchIds(
      req.user.userId,
      businessId,
    );
    const asOfDate = asOfDateStr ? this.reportsService.parseDate(asOfDateStr) : null;
    const { items, totalValue } = await this.reportsService.getInventoryValuationReport(
      businessId,
      branchFilter.branchId || null,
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
