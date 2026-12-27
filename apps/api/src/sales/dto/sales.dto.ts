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
import { PaymentMethod } from '@prisma/client';

export const SALES_PAYMENT_METHODS = ['CASH', 'BANK_TRANSFER', 'MOBILE_MONEY', 'CARD'] as const;

export class CheckoutLineDto {
  @ApiProperty() @IsUUID() variantId!: string;
  @ApiProperty({ description: 'Quantity sold (positive)' })
  @IsNumber()
  @Min(0.001)
  quantity!: number;
}

export class CheckoutPaymentDto {
  @ApiProperty({ enum: SALES_PAYMENT_METHODS })
  @IsIn(SALES_PAYMENT_METHODS)
  method!: PaymentMethod;

  @ApiPropertyOptional({
    description:
      'Amount applied to the sale total. Required for split payments; when ' +
      'omitted the payment covers the remaining total (single-payment mode).',
  })
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  amount?: number;

  @ApiPropertyOptional({ description: 'Cash tendered — required for CASH' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  amountTendered?: number;

  @ApiPropertyOptional({ description: 'Optional payment reference (transfer ref, etc.)' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reference?: string;
}

export class CreateSaleDto {
  @ApiProperty({ type: [CheckoutLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CheckoutLineDto)
  lines!: CheckoutLineDto[];

  @ApiPropertyOptional({
    type: CheckoutPaymentDto,
    description: 'Single payment covering the full total. Mutually exclusive with `payments`.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => CheckoutPaymentDto)
  payment?: CheckoutPaymentDto;

  @ApiPropertyOptional({
    type: [CheckoutPaymentDto],
    description:
      'Split payments — each entry applies `amount` of the total; amounts must ' +
      'sum to the sale total. Mutually exclusive with `payment`.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CheckoutPaymentDto)
  payments?: CheckoutPaymentDto[];

  @ApiPropertyOptional({
    description: 'Authorized order-level discount in ETB (>= 0, <= subtotal)',
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  discount?: number;

  @ApiPropertyOptional({
    description: 'Client idempotency key — replays return the original sale',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;

  @ApiPropertyOptional({
    description: 'Offline-origin marker: stable client operation id',
  })
  @IsOptional()
  @IsUUID()
  clientTransactionId?: string;

  @ApiPropertyOptional({
    description:
      'Register session (CashierShift) to attribute this sale to. Must be OPEN, ' +
      'on this branch, and owned by the caller. When omitted, the caller’s open ' +
      'session on the branch is attached automatically if one exists.',
  })
  @IsOptional()
  @IsUUID()
  shiftId?: string;
}

export class SaleQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) q?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() method?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() status?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() cashierMembershipId?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class VoidSaleDto {
  @ApiProperty({ description: 'Mandatory void reason' })
  @IsString()
  @MaxLength(300)
  reason!: string;
}

export class ReturnLineDto {
  @ApiProperty() @IsUUID() saleLineId!: string;
  @ApiProperty({ description: 'Quantity to return (<= sold - already returned)' })
  @IsNumber()
  @Min(0.001)
  quantity!: number;
  @ApiProperty() @IsString() @MaxLength(300) reason!: string;
  @ApiPropertyOptional({
    description: 'Whether units may return to sellable stock (restock)',
    default: true,
  })
  @IsOptional()
  restock?: boolean;
}

export class CreateReturnDto {
  @ApiProperty({ type: [ReturnLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ReturnLineDto)
  lines!: ReturnLineDto[];

  @ApiProperty({ enum: SALES_PAYMENT_METHODS })
  @IsIn(SALES_PAYMENT_METHODS)
  refundMethod!: PaymentMethod;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) notes?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) idempotencyKey?: string;
}
