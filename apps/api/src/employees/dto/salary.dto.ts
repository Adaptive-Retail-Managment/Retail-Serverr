import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaymentMethod } from '@prisma/client';

export const SALARY_PERIOD_TYPES = ['MONTHLY', 'DAILY'] as const;
export const SALARY_PAYMENT_METHODS: PaymentMethod[] = [
  'CASH',
  'CARD',
  'BANK_TRANSFER',
  'MOBILE_MONEY',
];

export class SalaryTermsDto {
  @ApiPropertyOptional({
    enum: SALARY_PERIOD_TYPES,
    nullable: true,
    description: 'null clears the salary agreement',
  })
  @IsOptional()
  @IsIn([...SALARY_PERIOD_TYPES, null] as const)
  salaryType?: (typeof SALARY_PERIOD_TYPES)[number] | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  salaryAmount?: number | null;
}

export class UpsertSalaryRecordDto {
  @ApiProperty({ enum: SALARY_PERIOD_TYPES })
  @IsIn(SALARY_PERIOD_TYPES)
  periodType!: (typeof SALARY_PERIOD_TYPES)[number];

  /** MONTHLY: 'YYYY-MM' · DAILY: 'YYYY-MM-DD' */
  @ApiProperty({ example: '2026-12' })
  @IsString()
  @Matches(/^\d{4}-\d{2}(-\d{2})?$/)
  periodKey!: string;

  @ApiPropertyOptional({ description: 'Amount due; defaults to the agreed salary terms' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  amountDue?: number;
}

export class RecordSalaryPaymentDto {
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0.01) amount!: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() paidAt?: string;
  @ApiPropertyOptional({ enum: SALARY_PAYMENT_METHODS })
  @IsOptional()
  @IsIn(SALARY_PAYMENT_METHODS)
  method?: PaymentMethod;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) reference?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class SalaryRecordQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() employeeId?: string;
  @ApiPropertyOptional({ enum: SALARY_PERIOD_TYPES })
  @IsOptional()
  @IsIn(SALARY_PERIOD_TYPES)
  periodType?: (typeof SALARY_PERIOD_TYPES)[number];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) periodKey?: string;
  @ApiPropertyOptional({ enum: ['UNPAID', 'PARTIAL', 'PAID', 'all'] })
  @IsOptional()
  @IsIn(['UNPAID', 'PARTIAL', 'PAID', 'all'])
  status?: 'UNPAID' | 'PARTIAL' | 'PAID' | 'all';
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(1) page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  pageSize?: number;
}
