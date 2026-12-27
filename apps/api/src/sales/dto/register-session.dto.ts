import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const REGISTER_SESSION_STATUSES = ['OPEN', 'CLOSING', 'CLOSED', 'RECONCILED'] as const;

export class OpenRegisterSessionDto {
  @ApiPropertyOptional({
    description:
      'Opening cash float in ETB (>= 0). When omitted the configured branch ' +
      'default or terminal override is used.',
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  openingFloat?: number;

  @ApiPropertyOptional({ description: 'POS terminal — defaults to the branch register' })
  @IsOptional()
  @IsUUID()
  terminalId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string;
}

export class EnsureRegisterSessionDto {
  @ApiPropertyOptional({ description: 'POS terminal — defaults to the branch register' })
  @IsOptional()
  @IsUUID()
  terminalId?: string;
}

export class CloseRegisterSessionDto {
  @ApiProperty({ description: 'Physically counted cash in the drawer (ETB, >= 0)' })
  @IsNumber()
  @Min(0)
  actualCash!: number;

  @ApiPropertyOptional({ description: 'Explanation recorded with the reconciliation' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string;
}

export const CASH_MOVEMENT_KINDS = ['CASH_IN', 'CASH_OUT'] as const;

export class RecordCashMovementDto {
  @ApiProperty({ enum: CASH_MOVEMENT_KINDS })
  @IsIn(CASH_MOVEMENT_KINDS)
  type!: (typeof CASH_MOVEMENT_KINDS)[number];

  @ApiProperty({ description: 'Amount in ETB (> 0)' })
  @IsNumber()
  @Min(0.01)
  amount!: number;

  @ApiPropertyOptional({ description: 'Reason — required for cash out' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class HandoverRegisterSessionDto {
  @ApiProperty({ description: 'Membership receiving the register' })
  @IsUUID()
  toMembershipId!: string;

  @ApiProperty({ description: 'Physically counted cash handed over (ETB, >= 0)' })
  @IsNumber()
  @Min(0)
  actualCash!: number;

  @ApiPropertyOptional({ description: 'Handover notes / discrepancy explanation' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string;
}

export class RegisterBranchConfigDto {
  @ApiPropertyOptional({ description: 'Auto-open a session when a cashier enters POS' })
  @IsOptional()
  autoOpen?: boolean;

  @ApiPropertyOptional({
    description: 'Branch default opening float in ETB; null clears the override',
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  openingFloat?: number | null;

  @ApiPropertyOptional({
    description: 'Absolute cash variance above which a close requires manager review',
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  varianceReviewThreshold?: number;

  @ApiPropertyOptional({ description: 'Hours after which an open session is flagged stale' })
  @IsOptional()
  @IsNumber()
  @Min(1)
  staleHours?: number;
}

export class UpdateTerminalDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({
    description: 'Per-register opening float override in ETB; null clears it',
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  defaultOpeningFloat?: number | null;
}

export class RegisterSessionQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional({ enum: REGISTER_SESSION_STATUSES })
  @IsOptional()
  @IsIn(REGISTER_SESSION_STATUSES)
  status?: (typeof REGISTER_SESSION_STATUSES)[number];
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}
