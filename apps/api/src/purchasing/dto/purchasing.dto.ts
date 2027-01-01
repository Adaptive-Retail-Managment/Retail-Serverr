import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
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

// ---- Suppliers ------------------------------------------------------------

export class SupplierInputDto {
  @ApiProperty() @IsString() @MaxLength(200) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) code?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(254) email?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(32) phone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) address?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) contactPerson?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) taxId?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() paymentTermsDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) notes?: string;
}

export class SupplierStatusDto {
  @ApiProperty({ enum: ['ACTIVE', 'INACTIVE'] }) @IsIn(['ACTIVE', 'INACTIVE']) status!: string;
}

export class SupplierQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) q?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['ACTIVE', 'INACTIVE', 'all']) status?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

// ---- Purchase orders --------------------------------------------------------

export class PoLineInputDto {
  @ApiProperty() @IsUUID() variantId!: string;
  @ApiProperty({ description: 'Ordered quantity (positive)' })
  @IsNumber()
  @Min(0.001)
  orderedQuantity!: number;
  @ApiPropertyOptional({ description: 'Unit cost — server falls back to catalog cost' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  unitCost?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) notes?: string;
}

export class PoInputDto {
  @ApiProperty() @IsUUID() branchId!: string;
  @ApiProperty() @IsUUID() supplierId!: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() expectedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  discount?: number;
  @ApiPropertyOptional({ type: [PoLineInputDto] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PoLineInputDto)
  lines?: PoLineInputDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) idempotencyKey?: string;
}

export class PoQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() supplierId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) q?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class PoActionDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) reason?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) idempotencyKey?: string;
}

// ---- Deliveries / receiving -------------------------------------------------

export class ReceiveLineDto {
  @ApiProperty() @IsUUID() purchaseOrderLineId!: string;
  @ApiProperty({ description: 'Quantity physically received (>= 0)' })
  @IsNumber()
  @Min(0)
  receivedQuantity!: number;
  @ApiPropertyOptional({ description: 'Defaults to receivedQuantity' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  acceptedQuantity?: number;
  @ApiPropertyOptional({ description: 'Defaults to received - accepted' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  rejectedQuantity?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) rejectionReason?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) batchNumber?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() expiryDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) unitCost?: number;
}

export class ReceiveDeliveryDto {
  @ApiPropertyOptional({ type: [ReceiveLineDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReceiveLineDto)
  lines?: ReceiveLineDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) supplierDeliveryNote?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) idempotencyKey?: string;
}

// ---- Supplier payments -------------------------------------------------------

const SUPPLIER_PAYMENT_METHODS = [
  'CASH',
  'CARD',
  'BANK_TRANSFER',
  'MOBILE_MONEY',
  'STORE_CREDIT',
] as const;

export class RecordSupplierPaymentDto {
  @ApiProperty({ description: 'Payment amount — must not exceed the PO balance' })
  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  amount!: number;
  @ApiPropertyOptional({ enum: SUPPLIER_PAYMENT_METHODS })
  @IsOptional()
  @IsIn(SUPPLIER_PAYMENT_METHODS)
  method?: (typeof SUPPLIER_PAYMENT_METHODS)[number];
  @ApiPropertyOptional() @IsOptional() @IsDateString() paidAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) reference?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) notes?: string;
}
