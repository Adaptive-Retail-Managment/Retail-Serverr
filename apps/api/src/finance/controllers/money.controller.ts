import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../identity/guards/jwt-auth.guard';
import { BusinessAccessGuard } from '../../business/guards/business-access.guard';
import { PermissionGuard } from '../../business/guards/permission.guard';
import {
  RequireAnyPermissions,
  RequirePermissions,
} from '../../business/decorators/require-permissions.decorator';
import { PlanFeatureGuard, RequirePlanFeature } from '../../entitlements/plan-feature.guard';
import { MoneyService } from '../services/money.service';
import {
  CashEntryQueryDto,
  CreateCashEntryDto,
  CreateSupplierLedgerDto,
  SupplierLedgerQueryDto,
} from '../dto/finance.dto';

interface AuthenticatedRequest {
  user: { userId: string };
}

/**
 * Money management records — non-POS cash book entries and the standalone
 * supplier payable ledger. Read-only surfaces for reports viewers; writes
 * are owner-only financial administration, same boundary as expenses and
 * supplier management. Recorded entries are operational records — they
 * never execute payments.
 */
@ApiTags('money')
@ApiBearerAuth()
@Controller('api/v1/businesses/:businessId')
@UseGuards(JwtAuthGuard, BusinessAccessGuard, PermissionGuard, PlanFeatureGuard)
export class MoneyController {
  constructor(private readonly money: MoneyService) {}

  @Get('cash-entries')
  @ApiOperation({ summary: 'List non-POS cash in/out entries with totals' })
  @RequirePermissions('expenses.manage')
  listCashEntries(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: CashEntryQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.money.listCashEntries(req.user.userId, businessId, query);
  }

  @Post('cash-entries')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Record a cash-in or cash-out outside POS' })
  @RequirePermissions('expenses.manage')
  @RequirePlanFeature('expenses')
  createCashEntry(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() dto: CreateCashEntryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.money.createCashEntry(req.user.userId, businessId, dto);
  }

  @Get('supplier-ledger')
  @ApiOperation({ summary: 'List supplier payable ledger entries' })
  @RequireAnyPermissions('suppliers.manage', 'purchasing.manage', 'reports.view', 'reports.branch')
  listSupplierLedger(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: SupplierLedgerQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.money.listSupplierLedger(req.user.userId, businessId, query);
  }

  @Get('supplier-ledger/summary')
  @ApiOperation({ summary: 'Outstanding owed/paid balance per supplier' })
  @RequireAnyPermissions('suppliers.manage', 'purchasing.manage', 'reports.view', 'reports.branch')
  supplierLedgerSummary(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.money.supplierLedgerSummary(req.user.userId, businessId);
  }

  @Post('supplier-ledger')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Record an amount owed or a payment already made' })
  @RequirePermissions('suppliers.manage')
  @RequirePlanFeature('purchasing')
  createSupplierLedgerEntry(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() dto: CreateSupplierLedgerDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.money.createSupplierLedgerEntry(req.user.userId, businessId, dto);
  }
}
