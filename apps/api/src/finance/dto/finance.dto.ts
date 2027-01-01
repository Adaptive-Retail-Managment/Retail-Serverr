import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PaymentMethod } from '@prisma/client';

export const EXPENSE_CATEGORIES = [
  'RENT',
  'ELECTRICITY',
  'WATER',
  'INTERNET',
  'TRANSPORTATION',
  'UTILITIES',
  'MAINTENANCE',
  'SUPPLIES',
  'SALARIES',
  'MARKETING',
  'PACKAGING',
  'OFFICE_SUPPLIES',
  'OTHER',
] as const;

export const EXPENSE_PAYMENT_METHODS: PaymentMethod[] = [
  'CASH',
  'CARD',
  'BANK_TRANSFER',
  'MOBILE_MONEY',
  'STORE_CREDIT',
  'OTHER',
];

export class ExpenseQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional({ enum: EXPENSE_CATEGORIES })
  @IsOptional()
  @IsIn(EXPENSE_CATEGORIES)
  category?: (typeof EXPENSE_CATEGORIES)[number];
  @ApiPropertyOptional({ enum: ['ACTIVE', 'VOIDED', 'all'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'VOIDED', 'all'])
  status?: 'ACTIVE' | 'VOIDED' | 'all';
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) q?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(1) page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class CreateExpenseDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(200) title!: string;
  @ApiProperty({ enum: EXPENSE_CATEGORIES })
  @IsIn(EXPENSE_CATEGORIES)
  category!: (typeof EXPENSE_CATEGORIES)[number];
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0.01) amount!: number;
  @ApiProperty() @IsDateString() expenseDate!: string;
  @ApiPropertyOptional({ enum: EXPENSE_PAYMENT_METHODS })
  @IsOptional()
  @IsIn(EXPENSE_PAYMENT_METHODS)
  paymentMethod?: PaymentMethod;
  @ApiPropertyOptional({ description: 'Branch id; omit for a business-wide expense' })
  @IsOptional()
  @IsUUID()
  branchId?: string;
  @ApiPropertyOptional({ description: 'Optional receipt/invoice reference entered by the user' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  receiptRef?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
}

export class UpdateExpenseDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(2) @MaxLength(200) title?: string;
  @ApiPropertyOptional({ enum: EXPENSE_CATEGORIES })
  @IsOptional()
  @IsIn(EXPENSE_CATEGORIES)
  category?: (typeof EXPENSE_CATEGORIES)[number];
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0.01) amount?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() expenseDate?: string;
  @ApiPropertyOptional({ enum: EXPENSE_PAYMENT_METHODS })
  @IsOptional()
  @IsIn(EXPENSE_PAYMENT_METHODS)
  paymentMethod?: PaymentMethod;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) receiptRef?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
}

// -- Cash book (non-POS cash in/out) --------------------------------------------

export const CASH_ENTRY_DIRECTIONS = ['IN', 'OUT'] as const;
export type CashEntryDirection = (typeof CASH_ENTRY_DIRECTIONS)[number];

export class CashEntryQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional({ enum: CASH_ENTRY_DIRECTIONS })
  @IsOptional()
  @IsIn(CASH_ENTRY_DIRECTIONS)
  direction?: CashEntryDirection | 'all';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) reason?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) q?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(1) page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class CreateCashEntryDto {
  @ApiProperty() @IsUUID() branchId!: string;
  @ApiProperty({ enum: CASH_ENTRY_DIRECTIONS })
  @IsIn(CASH_ENTRY_DIRECTIONS)
  direction!: CashEntryDirection;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0.01) amount!: number;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(60) reason!: string;
  @ApiPropertyOptional() @IsDateString() occurredAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

// -- Supplier payable ledger (amounts owed + payments already made) --------------

export const SUPPLIER_LEDGER_KINDS = ['OWED', 'PAYMENT'] as const;
export type SupplierLedgerKind = (typeof SUPPLIER_LEDGER_KINDS)[number];

export class SupplierLedgerQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() supplierId?: string;
  @ApiPropertyOptional({ enum: [...SUPPLIER_LEDGER_KINDS, 'all'] })
  @IsOptional()
  @IsIn([...SUPPLIER_LEDGER_KINDS, 'all'])
  kind?: SupplierLedgerKind | 'all';
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) q?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(1) page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class CreateSupplierLedgerDto {
  @ApiProperty() @IsUUID() supplierId!: string;
  @ApiProperty({ enum: SUPPLIER_LEDGER_KINDS })
  @IsIn(SUPPLIER_LEDGER_KINDS)
  kind!: SupplierLedgerKind;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0.01) amount!: number;
  @ApiPropertyOptional({ enum: EXPENSE_PAYMENT_METHODS })
  @IsOptional()
  @IsIn(EXPENSE_PAYMENT_METHODS)
  method?: PaymentMethod;
  @ApiPropertyOptional() @IsDateString() occurredAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class FinanceOverviewQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
}

export class FinanceReportQueryDto extends FinanceOverviewQueryDto {
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(1) page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export const FINANCIAL_ACTIVITY_TYPES = [
  'sale',
  'refund',
  'expense',
  'salary_payment',
  'supplier_payment',
  'cash_in',
  'cash_out',
] as const;

export class FinanceActivityQueryDto extends FinanceReportQueryDto {
  @ApiPropertyOptional({ enum: [...FINANCIAL_ACTIVITY_TYPES, 'all'] })
  @IsOptional()
  @IsIn([...FINANCIAL_ACTIVITY_TYPES, 'all'])
  type?: (typeof FINANCIAL_ACTIVITY_TYPES)[number] | 'all';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) q?: string;
}
