import {
  Body,
  Controller,
  Delete,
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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { BusinessAccessGuard } from '../business/guards/business-access.guard';
import { PermissionGuard } from '../business/guards/permission.guard';
import { RequirePermissions } from '../business/decorators/require-permissions.decorator';
import { IsBoolean, IsString, MaxLength, MinLength } from 'class-validator';
import { PaymentsService } from './payments.service';

class CancelAtPeriodEndDto {
  @IsBoolean()
  cancelAtPeriodEnd!: boolean;
}

class SchedulePlanChangeDto {
  @IsString()
  @MinLength(2)
  @MaxLength(40)
  planCode!: string;
}

interface AuthenticatedRequest {
  user: { userId: string };
}

/**
 * Owner-facing subscription surface. Read + lifecycle actions only —
 * payment initialization/verification stays under /v1/payments.
 * Every route requires subscription.manage on top of tenant access.
 */
@ApiTags('subscription')
@ApiBearerAuth()
@Controller('api/v1/businesses/:businessId/subscription')
@UseGuards(JwtAuthGuard, BusinessAccessGuard, PermissionGuard)
@RequirePermissions('subscription.manage')
export class SubscriptionController {
  constructor(private readonly payments: PaymentsService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Current subscription, plan usage and recent payment attempts' })
  overview(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.payments.getSubscriptionOverview(req.user.userId, businessId);
  }

  @Get('pricing')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Plan price quotes for a billing cycle with the owner discount applied',
  })
  pricing(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Req() req: AuthenticatedRequest,
    @Query('billingCycle') billingCycle?: string,
  ) {
    const cycle = billingCycle === 'ANNUAL' ? 'ANNUAL' : 'MONTHLY';
    return this.payments.getPricingQuotes(req.user.userId, businessId, cycle);
  }

  @Patch()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Schedule or undo cancellation at the current period end' })
  setCancelAtPeriodEnd(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Req() req: AuthenticatedRequest,
    @Body() dto: CancelAtPeriodEndDto,
  ) {
    return this.payments.setCancelAtPeriodEnd(req.user.userId, businessId, dto.cancelAtPeriodEnd);
  }

  @Post('plan-change')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Schedule a downgrade to take effect at the current period end' })
  schedulePlanChange(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Req() req: AuthenticatedRequest,
    @Body() dto: SchedulePlanChangeDto,
  ) {
    return this.payments.schedulePlanChange(req.user.userId, businessId, dto.planCode);
  }

  @Delete('plan-change')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a pending scheduled plan change' })
  cancelPlanChange(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.payments.cancelPlanChange(req.user.userId, businessId);
  }

  @Post('attempts/:attemptId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a still-pending payment attempt' })
  cancelAttempt(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.payments.cancelAttempt(req.user.userId, businessId, attemptId);
  }
}
