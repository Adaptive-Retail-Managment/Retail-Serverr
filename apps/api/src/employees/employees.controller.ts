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
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { EmployeesService } from './employees.service';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { BusinessAccessGuard } from '../business/guards/business-access.guard';
import { PermissionGuard } from '../business/guards/permission.guard';
import { RequirePermissions } from '../business/decorators/require-permissions.decorator';
import { PlanFeatureGuard, RequirePlanFeature } from '../entitlements/plan-feature.guard';
import {
  CreateEmployeeDto,
  CreateInvitationDto,
  EmployeeQueryDto,
  EmployeeResponseDto,
  EmployeeStatusDto,
  InvitationResponseDto,
  PendingInvitationResponseDto,
  UpdateEmployeeDto,
} from './dto/employee.dto';

interface AuthenticatedRequest {
  user: { userId: string };
}

/**
 * Employees endpoints — every route is tenant-scoped by :businessId and
 * requires the `employees.manage` permission on top of business access.
 */
@ApiTags('employees')
@Controller('v1/businesses/:businessId/employees')
@UseGuards(JwtAuthGuard, BusinessAccessGuard, PermissionGuard, PlanFeatureGuard)
@RequirePermissions('employees.manage')
@RequirePlanFeature('employees')
@ApiBearerAuth()
export class EmployeesController {
  constructor(private readonly employeesService: EmployeesService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List employees for a business' })
  @ApiResponse({ status: 200, type: [EmployeeResponseDto] })
  @ApiResponse({ status: 403, description: 'Missing employees.manage permission' })
  async list(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: EmployeeQueryDto,
  ): Promise<EmployeeResponseDto[]> {
    return this.employeesService.list(businessId, query);
  }

  @Post('invitations')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Invite an employee to claim a digital account' })
  @ApiResponse({ status: 201, type: InvitationResponseDto })
  @ApiResponse({ status: 409, description: 'Pending invitation already exists' })
  async invite(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() dto: CreateInvitationDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<InvitationResponseDto> {
    return this.employeesService.invite(req.user.userId, businessId, dto);
  }

  @Get('invitations')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List pending employee invitations' })
  @ApiResponse({ status: 200, type: [PendingInvitationResponseDto] })
  async listInvitations(
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ): Promise<PendingInvitationResponseDto[]> {
    return this.employeesService.listInvitations(businessId);
  }

  @Get(':employeeId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get an employee record' })
  @ApiResponse({ status: 200, type: EmployeeResponseDto })
  @ApiResponse({ status: 404, description: 'Employee not found' })
  async get(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
  ): Promise<EmployeeResponseDto> {
    return this.employeesService.get(businessId, employeeId);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create an employee record' })
  @ApiResponse({ status: 201, type: EmployeeResponseDto })
  @ApiResponse({ status: 409, description: 'Employee code conflict' })
  async create(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() dto: CreateEmployeeDto,
  ): Promise<EmployeeResponseDto> {
    return this.employeesService.create(businessId, dto);
  }

  @Patch(':employeeId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update an employee record and branch assignments' })
  @ApiResponse({ status: 200, type: EmployeeResponseDto })
  async update(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Body() dto: UpdateEmployeeDto,
  ): Promise<EmployeeResponseDto> {
    return this.employeesService.update(businessId, employeeId, dto);
  }

  @Patch(':employeeId/status')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Activate, suspend or terminate an employee' })
  @ApiResponse({ status: 200, type: EmployeeResponseDto })
  async setStatus(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Body() dto: EmployeeStatusDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<EmployeeResponseDto> {
    return this.employeesService.setStatus(businessId, employeeId, dto.status, req.user.userId);
  }

  @Post('invitations/:invitationId/revoke')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke a pending invitation' })
  @ApiResponse({ status: 200, description: 'Invitation revoked' })
  @ApiResponse({ status: 404, description: 'Invitation not found' })
  @ApiResponse({ status: 400, description: 'Invitation already accepted or expired' })
  async revokeInvitation(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('invitationId', ParseUUIDPipe) invitationId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<{ message: string }> {
    return this.employeesService.revokeInvitation(req.user.userId, businessId, invitationId);
  }

  @Post('invitations/:invitationId/resend')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resend a pending invitation email' })
  @ApiResponse({ status: 200, description: 'Invitation email resent' })
  @ApiResponse({ status: 404, description: 'Invitation not found' })
  @ApiResponse({ status: 400, description: 'Invitation already accepted or expired' })
  async resendInvitation(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('invitationId', ParseUUIDPipe) invitationId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<{ message: string }> {
    return this.employeesService.resendInvitation(req.user.userId, businessId, invitationId);
  }
}
