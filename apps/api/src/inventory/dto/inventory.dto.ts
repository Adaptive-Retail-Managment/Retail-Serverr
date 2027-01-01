import { Type } from 'class-transformer';
import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  AdjustmentReason,
  AdjustmentType,
  BatchStatus,
  StockMovementType,
  StocktakeStatus,
  TransferStatus,
} from '@prisma/client';

// ---------------------------------------------------------------------------
// Shared query params
// ---------------------------------------------------------------------------

export class PaginationQueryDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class BalanceQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() variantId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() productId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) q?: string;
}

export class MovementQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() variantId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() productId?: string;
  @ApiPropertyOptional({ enum: StockMovementType })
  @IsOptional()
  @IsEnum(StockMovementType)
  type?: StockMovementType;
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) q?: string;
}

export class BatchQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() variantId?: string;
  @ApiPropertyOptional({ enum: BatchStatus })
  @IsOptional()
  @IsEnum(BatchStatus)
  status?: BatchStatus;
}

export class ExpiryQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional({ description: 'Days ahead to consider "expiring soon"', default: 90 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3650)
  withinDays?: number;
}

// ---------------------------------------------------------------------------
// Receipts (manual stock receiving — no purchase order required)
// ---------------------------------------------------------------------------

export class ReceiptLineDto {
  @ApiProperty() @IsUUID() variantId!: string;
  @ApiProperty({ description: 'Quantity received (positive)' })
  @IsNumber()
  @Min(0.001)
  quantity!: number;
  @ApiPropertyOptional({ description: 'Unit cost in business currency' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  unitCost?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) batchNumber?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() expiryDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() locationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) notes?: string;
}

export class CreateReceiptDto {
  @ApiProperty({ type: [ReceiptLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ReceiptLineDto)
  lines!: ReceiptLineDto[];

  @ApiPropertyOptional({ description: 'Auto-generated if blank' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reference?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;

  @ApiPropertyOptional({ description: 'Receiving reason' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  reason?: string;

  @ApiPropertyOptional({ description: 'Optional supplier name or invoice reference' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  supplierReference?: string;

  @ApiPropertyOptional({ description: 'Required when reason is "other"' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  otherExplanation?: string;

  @ApiPropertyOptional({
    description: 'Client idempotency key — replays return the original result',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;
}

// ---------------------------------------------------------------------------
// Adjustments
// ---------------------------------------------------------------------------

export const ADJUSTMENT_REASONS = [
  'COUNT_VARIANCE',
  'DAMAGE',
  'EXPIRY',
  'THEFT',
  'FOUND',
  'CORRECTION',
  'RECONCILIATION',
] as const;

export class AdjustmentLineDto {
  @ApiProperty() @IsUUID() variantId!: string;
  @ApiProperty({ description: 'Signed quantity change (non-zero)' })
  @IsNumber()
  quantityDelta!: number;
  @ApiProperty({ enum: ADJUSTMENT_REASONS })
  @IsIn(ADJUSTMENT_REASONS)
  reason!: AdjustmentReason;
  @ApiProperty({ description: 'Mandatory human-readable reason' })
  @IsString()
  @IsNotEmptyCustom()
  @MaxLength(300)
  reasonText!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() batchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) unitCost?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) notes?: string;
}

function IsNotEmptyCustom(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isNotEmptyCustom',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown) {
          return typeof value === 'string' && value.trim().length > 0;
        },
        defaultMessage(args: ValidationArguments) {
          return `${args.property} must not be empty`;
        },
      },
    });
  };
}

export class CreateAdjustmentDto {
  @ApiProperty({ type: [AdjustmentLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => AdjustmentLineDto)
  lines!: AdjustmentLineDto[];

  @ApiPropertyOptional() @IsOptional() @IsUUID() stocktakeSessionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) idempotencyKey?: string;
}

// ---------------------------------------------------------------------------
// Stocktakes
// ---------------------------------------------------------------------------

export class CreateStocktakeDto {
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
  @ApiPropertyOptional({
    type: [String],
    description: 'Restrict snapshot to these variants; default = all stocked variants',
  })
  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  variantIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) idempotencyKey?: string;
}

export class StocktakeCountDto {
  @ApiProperty() @IsUUID() variantId!: string;
  @ApiProperty({ description: 'Physically counted quantity (>= 0)' })
  @IsNumber()
  @Min(0)
  countedQuantity!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) notes?: string;
}

export class SubmitStocktakeCountsDto {
  @ApiProperty({ type: [StocktakeCountDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => StocktakeCountDto)
  counts!: StocktakeCountDto[];
}

// ---------------------------------------------------------------------------
// Transfers
// ---------------------------------------------------------------------------

export class TransferLineInputDto {
  @ApiProperty() @IsUUID() variantId!: string;
  @ApiProperty({ description: 'Quantity to transfer (positive)' })
  @IsNumber()
  @Min(0.001)
  quantity!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) notes?: string;
}

export class CreateTransferDto {
  @ApiProperty() @IsUUID() fromBranchId!: string;
  @ApiProperty() @IsUUID() toBranchId!: string;
  @ApiProperty({ type: [TransferLineInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => TransferLineInputDto)
  lines!: TransferLineInputDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) idempotencyKey?: string;
}

export class ReceiveTransferLineDto {
  @ApiProperty() @IsUUID() variantId!: string;
  @ApiProperty({ description: 'Quantity physically received (<= dispatched)' })
  @IsNumber()
  @Min(0)
  quantityReceived!: number;
  @ApiPropertyOptional({ description: 'Defaults to quantityReceived' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  quantityAccepted?: number;
  @ApiPropertyOptional({ description: 'Defaults to quantityReceived - quantityAccepted' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  quantityRejected?: number;
  @ApiPropertyOptional() @IsOptional() @IsUUID() batchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) notes?: string;
}

export class ReceiveTransferDto {
  @ApiPropertyOptional({
    type: [ReceiveTransferLineDto],
    description: 'Defaults to receiving all remaining dispatched quantities',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReceiveTransferLineDto)
  lines?: ReceiveTransferLineDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) number?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) idempotencyKey?: string;
}

// ---------------------------------------------------------------------------
// Batches / quarantine / expiry
// ---------------------------------------------------------------------------

export class QuarantineBatchDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

// ---------------------------------------------------------------------------
// Response DTOs (kept as interfaces — services return plain objects)
// ---------------------------------------------------------------------------

export interface PageDto<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export { StocktakeStatus, TransferStatus, AdjustmentType };
