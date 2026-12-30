import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SalaryService } from './salary.service';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { BusinessAccessGuard } from '../business/guards/business-access.guard';
import { PermissionGuard } from '../business/guards/permission.guard';
import { RequirePermissions } from '../business/decorators/require-permissions.decorator';
import { PlanFeatureGuard, RequirePlanFeature } from '../entitlements/plan-feature.guard';
import {
  RecordSalaryPaymentDto,
  SalaryRecordQueryDto,
  SalaryTermsDto,
  UpsertSalaryRecordDto,
} from './dto/salary.dto';

interface AuthenticatedRequest {
  user: { userId: string };
}

/**
 * Salary tracking endpoints — same guard stack as the employees directory
 * (`employees.manage` + `employees` plan feature). Literal routes are
 * declared before `:employeeId` patterns so they cannot be captured as an
 * employee id.
 */
@ApiTags('employees')
@ApiBearerAuth()
@Controller('api/v1/businesses/:businessId/employees')
@UseGuards(JwtAuthGuard, BusinessAccessGuard, PermissionGuard, PlanFeatureGuard)
@RequirePermissions('employees.manage')
@RequirePlanFeature('employees')
export class SalaryController {
  constructor(private readonly salary: SalaryService) {}

  @Get('salary-records')
  @ApiOperation({ summary: 'List salary obligations with payment status' })
  listRecords(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: SalaryRecordQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.salary.listRecords(req.user.userId, businessId, query);
  }

  @Get(':employeeId/salary')
  @ApiOperation({ summary: 'Salary terms and period records for one employee' })
  getEmployeeSalary(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.salary.getEmployeeSalary(req.user.userId, businessId, employeeId);
  }

  @Put(':employeeId/salary-terms')
  @ApiOperation({ summary: 'Set the agreed monthly/daily salary amount' })
  setSalaryTerms(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Body() dto: SalaryTermsDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.salary.setSalaryTerms(req.user.userId, businessId, employeeId, dto);
  }

  @Post(':employeeId/salary-records')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create the salary obligation for one period (idempotent)' })
  upsertRecord(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Body() dto: UpsertSalaryRecordDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.salary.upsertRecord(req.user.userId, businessId, employeeId, dto);
  }

  @Post('salary-records/:recordId/payments')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Record a full or partial salary payment' })
  recordPayment(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('recordId', ParseUUIDPipe) recordId: string,
    @Body() dto: RecordSalaryPaymentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.salary.recordPayment(req.user.userId, businessId, recordId, dto);
  }
}
