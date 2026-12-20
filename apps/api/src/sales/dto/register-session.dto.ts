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
  @ApiProperty({ description: 'Opening cash float in ETB (>= 0)' })
  @IsNumber()
  @Min(0)
  openingFloat!: number;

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

export class CloseRegisterSessionDto {
  @ApiProperty({ description: 'Physically counted cash in the drawer (ETB, >= 0)' })
  @IsNumber()
  @Min(0)
  actualCash!: number;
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
