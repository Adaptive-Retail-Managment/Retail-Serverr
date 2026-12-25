import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { BUSINESS_TYPES, type BusinessTypeValue } from '../../business/dto/create-business.dto';

export const BUSINESS_STATUSES = ['ACTIVE', 'SUSPENDED', 'ARCHIVED'] as const;
export type BusinessStatusValue = (typeof BUSINESS_STATUSES)[number];

export const SUBSCRIPTION_STATUSES = [
  'TRIALING',
  'ACTIVE',
  'PAST_DUE',
  'SUSPENDED',
  'CANCELLED',
  'EXPIRED',
] as const;
export type SubscriptionStatusValue = (typeof SUBSCRIPTION_STATUSES)[number];

export const USER_STATUSES = ['ACTIVE', 'INVITED', 'SUSPENDED', 'DEACTIVATED'] as const;
export type UserStatusValue = (typeof USER_STATUSES)[number];

export const PAYMENT_ATTEMPT_STATUSES = [
  'PENDING',
  'SUCCESS',
  'FAILED',
  'CANCELLED',
  'EXPIRED',
] as const;
export type PaymentAttemptStatusValue = (typeof PAYMENT_ATTEMPT_STATUSES)[number];

export class PaginationDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class ListBusinessesQueryDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'Case-insensitive business name search' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({ enum: BUSINESS_TYPES })
  @IsOptional()
  @IsIn(BUSINESS_TYPES)
  type?: BusinessTypeValue;

  @ApiPropertyOptional({ enum: BUSINESS_STATUSES })
  @IsOptional()
  @IsIn(BUSINESS_STATUSES)
  status?: BusinessStatusValue;

  @ApiPropertyOptional({ enum: SUBSCRIPTION_STATUSES })
  @IsOptional()
  @IsIn(SUBSCRIPTION_STATUSES)
  subscriptionStatus?: SubscriptionStatusValue;
}

export class BusinessStatusActionDto {
  @ApiPropertyOptional({
    enum: ['ACTIVATE', 'SUSPEND', 'REACTIVATE'],
    description: 'ACTIVATE and REACTIVATE both restore a SUSPENDED business to ACTIVE',
  })
  @IsIn(['ACTIVATE', 'SUSPEND', 'REACTIVATE'])
  action!: 'ACTIVATE' | 'SUSPEND' | 'REACTIVATE';

  @ApiPropertyOptional({
    description: 'Reason recorded in the audit trail. Required for SUSPEND.',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ListSubscriptionsQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: SUBSCRIPTION_STATUSES })
  @IsOptional()
  @IsIn(SUBSCRIPTION_STATUSES)
  status?: SubscriptionStatusValue;

  @ApiPropertyOptional({ description: 'Filter by billing cycle' })
  @IsOptional()
  @IsIn(['MONTHLY', 'ANNUAL'])
  billingCycle?: 'MONTHLY' | 'ANNUAL';
}

export class ListPaymentsQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: PAYMENT_ATTEMPT_STATUSES })
  @IsOptional()
  @IsIn(PAYMENT_ATTEMPT_STATUSES)
  status?: PaymentAttemptStatusValue;
}

export class ListUsersQueryDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'Search email or full name' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({ enum: USER_STATUSES })
  @IsOptional()
  @IsIn(USER_STATUSES)
  status?: UserStatusValue;

  @ApiPropertyOptional({ description: 'Only users holding a platform-level role' })
  @IsOptional()
  @IsIn(['true', 'false'])
  platformOnly?: 'true' | 'false';
}

export class ListAuditLogsQueryDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'Filter by target business id' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  businessId?: string;

  @ApiPropertyOptional({ description: 'Case-insensitive action substring' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  action?: string;
}

export class SetPlatformRoleDto {
  @ApiPropertyOptional({
    enum: ['PLATFORM_OWNER'],
    nullable: true,
    description: 'Role code to grant, or null/omit to revoke the platform role',
  })
  @IsOptional()
  @IsIn(['PLATFORM_OWNER'])
  roleCode?: 'PLATFORM_OWNER' | null;
}
