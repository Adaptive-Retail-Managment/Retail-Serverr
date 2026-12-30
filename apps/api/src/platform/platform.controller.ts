import { Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { PlatformAdminService } from './platform-admin.service';
import { PlatformOwnerGuard } from './platform-owner.guard';
import {
  BusinessStatusActionDto,
  ListAuditLogsQueryDto,
  ListBusinessesQueryDto,
  ListPaymentsQueryDto,
  ListSubscriptionsQueryDto,
  ListUsersQueryDto,
  SetPlatformRoleDto,
} from './dto/platform-admin.dto';
import { UpdatePlatformSettingDto } from './dto/update-platform-setting.dto';

interface AuthenticatedRequest {
  user: { userId: string };
}

/**
 * Platform administration API (`/api/v1/platform/*`).
 *
 * Every route requires JwtAuthGuard (global) + PlatformOwnerGuard. These
 * endpoints expose cross-tenant data and are never reachable through
 * business-scoped routes; PlatformOwnerGuard only checks the dedicated
 * User.platformRole relation, never business memberships.
 */
@ApiTags('platform')
@Controller('api/v1/platform')
@UseGuards(PlatformOwnerGuard)
@ApiBearerAuth()
export class PlatformController {
  constructor(private readonly platformAdmin: PlatformAdminService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Platform-wide metrics for the owner dashboard' })
  @ApiResponse({ status: 200, description: 'Aggregated platform metrics' })
  @ApiResponse({ status: 403, description: 'Not a platform owner' })
  getOverview() {
    return this.platformAdmin.getOverview();
  }

  @Get('businesses')
  @ApiOperation({ summary: 'List all businesses with search, filters and pagination' })
  listBusinesses(@Query() query: ListBusinessesQueryDto) {
    return this.platformAdmin.listBusinesses(query);
  }

  @Get('businesses/:businessId')
  @ApiOperation({
    summary: 'Business administration detail (owner, branches, subscription, audit)',
  })
  getBusinessDetail(@Param('businessId') businessId: string) {
    return this.platformAdmin.getBusinessDetail(businessId);
  }

  @Post('businesses/:businessId/status')
  @ApiOperation({ summary: 'Activate, suspend or reactivate a business (audited)' })
  @ApiResponse({ status: 400, description: 'Invalid transition or missing suspension reason' })
  @ApiResponse({ status: 404, description: 'Business not found' })
  updateBusinessStatus(
    @Req() req: AuthenticatedRequest,
    @Param('businessId') businessId: string,
    @Body() dto: BusinessStatusActionDto,
  ) {
    return this.platformAdmin.updateBusinessStatus(req.user.userId, businessId, dto);
  }

  @Get('subscriptions')
  @ApiOperation({ summary: 'List subscriptions across all businesses' })
  listSubscriptions(@Query() query: ListSubscriptionsQueryDto) {
    return this.platformAdmin.listSubscriptions(query);
  }

  @Get('plans')
  @ApiOperation({ summary: 'List subscription plans with features and ETB prices' })
  listPlans() {
    return this.platformAdmin.listPlans();
  }

  @Get('payments')
  @ApiOperation({ summary: 'List payment attempts (Chapa/manual) across all businesses' })
  listPayments(@Query() query: ListPaymentsQueryDto) {
    return this.platformAdmin.listPayments(query);
  }

  @Get('users')
  @ApiOperation({ summary: 'List users with memberships and platform roles' })
  listUsers(@Query() query: ListUsersQueryDto) {
    return this.platformAdmin.listUsers(query);
  }

  @Patch('users/:userId/platform-role')
  @ApiOperation({ summary: "Grant or revoke a user's platform role (audited)" })
  setPlatformRole(
    @Req() req: AuthenticatedRequest,
    @Param('userId') userId: string,
    @Body() dto: SetPlatformRoleDto,
  ) {
    return this.platformAdmin.setPlatformRole(req.user.userId, userId, dto.roleCode ?? null);
  }

  @Get('audit-logs')
  @ApiOperation({ summary: 'Platform audit trail (platform.* actions)' })
  listAuditLogs(@Query() query: ListAuditLogsQueryDto) {
    return this.platformAdmin.listAuditLogs(query);
  }

  @Get('settings')
  @ApiOperation({ summary: 'List platform-wide settings' })
  listSettings() {
    return this.platformAdmin.listSettings();
  }

  @Patch('settings/:key')
  @ApiOperation({ summary: 'Update a whitelisted platform setting (audited)' })
  @ApiResponse({ status: 400, description: 'Setting not editable or invalid value' })
  updateSetting(
    @Req() req: AuthenticatedRequest,
    @Param('key') key: string,
    @Body() dto: UpdatePlatformSettingDto,
  ) {
    return this.platformAdmin.updateSetting(req.user.userId, key, dto.value);
  }
}
