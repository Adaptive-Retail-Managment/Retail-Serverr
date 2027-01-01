import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../identity/guards/jwt-auth.guard';
import { BusinessAccessGuard } from '../../business/guards/business-access.guard';
import { PermissionGuard } from '../../business/guards/permission.guard';
import { RequirePermissions } from '../../business/decorators/require-permissions.decorator';
import { PlanFeatureGuard, RequirePlanFeature } from '../../entitlements/plan-feature.guard';
import { ExpensesService } from '../services/expenses.service';
import { CreateExpenseDto, ExpenseQueryDto, UpdateExpenseDto } from '../dto/finance.dto';

interface AuthenticatedRequest {
  user: { userId: string };
}

/**
 * Operating expenses — financial administration is owner-only
 * (`expenses.manage`, BUSINESS scope) and gated to plans that include the
 * `expenses` feature. Cashiers and managers receive 403.
 */
@ApiTags('expenses')
@ApiBearerAuth()
@Controller('api/v1/businesses/:businessId/expenses')
@UseGuards(JwtAuthGuard, BusinessAccessGuard, PermissionGuard, PlanFeatureGuard)
@RequirePermissions('expenses.manage')
@RequirePlanFeature('expenses')
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @Get()
  @ApiOperation({ summary: 'List expenses with filters and totals' })
  list(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: ExpenseQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.expenses.list(req.user.userId, businessId, query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Record an operating expense' })
  create(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() dto: CreateExpenseDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.expenses.create(req.user.userId, businessId, dto);
  }

  @Get(':expenseId')
  get(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('expenseId', ParseUUIDPipe) expenseId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.expenses.get(req.user.userId, businessId, expenseId);
  }

  @Patch(':expenseId')
  update(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('expenseId', ParseUUIDPipe) expenseId: string,
    @Body() dto: UpdateExpenseDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.expenses.update(req.user.userId, businessId, expenseId, dto);
  }

  @Post(':expenseId/receipt')
  @HttpCode(HttpStatus.OK)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload or replace the receipt file (JPEG/PNG/WebP/PDF, max 5 MB)' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  attachReceipt(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('expenseId', ParseUUIDPipe) expenseId: string,
    @UploadedFile() file: { originalname: string; mimetype: string; buffer: Buffer } | undefined,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.expenses.attachReceipt(req.user.userId, businessId, expenseId, file);
  }

  @Get(':expenseId/receipt')
  @ApiOperation({ summary: 'Download the attached receipt (authorized users only)' })
  getReceipt(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('expenseId', ParseUUIDPipe) expenseId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.expenses.getReceipt(req.user.userId, businessId, expenseId);
  }

  @Post(':expenseId/void')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Void an expense (kept for audit, excluded from totals)' })
  void(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('expenseId', ParseUUIDPipe) expenseId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.expenses.void(req.user.userId, businessId, expenseId);
  }
}
