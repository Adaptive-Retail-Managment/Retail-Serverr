import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { BusinessAccessGuard } from '../../business/guards/business-access.guard';
import { PermissionGuard } from '../../business/guards/permission.guard';
import {
  RequireAnyPermissions,
  RequirePermissions,
} from '../../business/decorators/require-permissions.decorator';
import { FinanceService } from '../services/finance.service';
import {
  FinanceActivityQueryDto,
  FinanceOverviewQueryDto,
  FinanceReportQueryDto,
} from '../dto/finance.dto';

interface AuthenticatedRequest {
  user: { userId: string };
}

/**
 * Financial overview — dashboard figures. Readable by reports.view
 * (business-wide) or reports.branch (assigned branches only, enforced
 * server-side through FinanceService.resolveScope).
 */
@ApiTags('finance')
@ApiBearerAuth()
@Controller('api/v1/businesses/:businessId/finance')
@UseGuards(BusinessAccessGuard, PermissionGuard)
export class FinanceController {
  constructor(private readonly finance: FinanceService) {}

  @Get('overview')
  @ApiOperation({
    summary: 'Financial overview: revenue, COGS, profit, OpEx, outstanding balances',
  })
  @RequireAnyPermissions('reports.view', 'reports.branch')
  async overview(
    @Param('businessId') businessId: string,
    @Query() query: FinanceOverviewQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const scope = await this.finance.resolveScope(req.user.userId, businessId, query);
    return this.finance.getOverview(scope);
  }
}

/**
 * Financial reports — same authorization model as the reports module:
 * reports.view (business-wide) or reports.branch (branch-clamped rows).
 * The salary report additionally requires reports.view because salary
 * obligations are not branch-attributed.
 */
@ApiTags('reports')
@ApiBearerAuth()
@Controller('api/v1/businesses/:businessId/reports/finance')
@UseGuards(BusinessAccessGuard, PermissionGuard)
export class FinanceReportsController {
  constructor(private readonly finance: FinanceService) {}

  @Get('profit-loss')
  @RequireAnyPermissions('reports.view', 'reports.branch')
  async profitLoss(
    @Param('businessId') businessId: string,
    @Query() query: FinanceOverviewQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const scope = await this.finance.resolveScope(req.user.userId, businessId, query);
    return this.finance.getProfitLoss(scope);
  }

  @Get('expense-breakdown')
  @RequireAnyPermissions('reports.view', 'reports.branch')
  async expenseBreakdown(
    @Param('businessId') businessId: string,
    @Query() query: FinanceOverviewQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const scope = await this.finance.resolveScope(req.user.userId, businessId, query);
    return this.finance.getExpenseBreakdown(scope);
  }

  @Get('salary')
  @RequirePermissions('reports.view')
  async salary(
    @Param('businessId') businessId: string,
    @Query() query: FinanceReportQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const scope = await this.finance.resolveScope(req.user.userId, businessId, query);
    return this.finance.getSalaryReport(scope, query.page ?? 1, query.pageSize ?? 50);
  }

  @Get('supplier-balances')
  @RequireAnyPermissions('reports.view', 'reports.branch')
  async supplierBalances(
    @Param('businessId') businessId: string,
    @Query() query: FinanceOverviewQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const scope = await this.finance.resolveScope(req.user.userId, businessId, query);
    return this.finance.getSupplierBalances(scope);
  }

  @Get('branch-profitability')
  @RequireAnyPermissions('reports.view', 'reports.branch')
  async branchProfitability(
    @Param('businessId') businessId: string,
    @Query() query: FinanceOverviewQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const scope = await this.finance.resolveScope(req.user.userId, businessId, query);
    return this.finance.getBranchProfitability(scope);
  }

  /**
   * Unified financial activity feed — sales, refunds, expenses, salary and
   * supplier payments in one chronological list. Read-only aggregation over
   * the same records the P&L uses; branch-scoped for restricted users.
   */
  @Get('activity')
  @RequireAnyPermissions('reports.view', 'reports.branch')
  async activity(
    @Param('businessId') businessId: string,
    @Query() query: FinanceActivityQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const scope = await this.finance.resolveScope(req.user.userId, businessId, query);
    return this.finance.getFinancialActivity(scope, query);
  }
}
