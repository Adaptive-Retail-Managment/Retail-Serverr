import { ApiProperty } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsUUID } from 'class-validator';
import { Transform } from 'class-transformer';
import { DateRangeQueryDto } from './date-range.dto';

/**
 * Combined query DTOs for report endpoints that accept more than one query
 * parameter. NestJS instantiates EACH `@Query()` DTO from the full query
 * object, so separate DTOs cause `forbidNonWhitelisted` to reject the other
 * DTO's properties — endpoints must use a single combined DTO instead.
 */

function stripTime({ value }: { value: unknown }) {
  return typeof value === 'string' ? value.split('T')[0] : value;
}

/** GET /reports/meta — required date range plus optional (currently unused) branch filter. */
export class ReportMetaQueryDto extends DateRangeQueryDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID('all')
  branchId?: string;
}

/** GET /reports/inventory/stock-movements — all filters optional. */
export class StockMovementQueryDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID('all')
  branchId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString(undefined, { message: 'startDate must be a valid ISO 8601 date' })
  @Transform(stripTime)
  startDate?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString(undefined, { message: 'endDate must be a valid ISO 8601 date' })
  @Transform(stripTime)
  endDate?: string;
}

/** GET /reports/inventory/valuation — optional branch filter and as-of date. */
export class ValuationQueryDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID('all')
  branchId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString(undefined, { message: 'asOfDate must be a valid ISO 8601 date' })
  @Transform(stripTime)
  asOfDate?: string;
}
