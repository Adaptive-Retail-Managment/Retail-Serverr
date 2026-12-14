import { ApiProperty } from '@nestjs/swagger';
import { ReportMetadataDto } from './common.dto';

/**
 * Stock balance item for inventory reports.
 */
export class StockBalanceItemDto {
  @ApiProperty({
    description: 'Branch ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  branchId!: string;

  @ApiProperty({
    description: 'Branch name',
    example: 'Downtown Store',
  })
  branchName!: string;

  @ApiProperty({
    description: 'Branch code',
    example: 'DT01',
  })
  branchCode!: string;

  @ApiProperty({
    description: 'Product variant ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  variantId!: string;

  @ApiProperty({
    description: 'Product variant SKU',
    example: 'SKU-001',
  })
  variantSku!: string;

  @ApiProperty({
    description: 'Product variant name',
    example: 'Red T-Shirt - Medium',
  })
  variantName!: string;

  @ApiProperty({
    description: 'Product ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  productId!: string;

  @ApiProperty({
    description: 'Product SKU',
    example: 'SKU-001',
  })
  productSku!: string;

  @ApiProperty({
    description: 'Product name',
    example: 'T-Shirt',
  })
  productName!: string;

  @ApiProperty({
    description: 'Quantity on hand',
    example: 100.5,
  })
  quantityOnHand!: number;

  @ApiProperty({
    description: 'Quantity reserved',
    example: 10.0,
  })
  quantityReserved!: number;

  @ApiProperty({
    description: 'Quantity in transit',
    example: 5.0,
  })
  quantityInTransit!: number;

  @ApiProperty({
    description: 'Available quantity (on hand - reserved)',
    example: 90.5,
  })
  availableQuantity!: number;

  @ApiProperty({
    description: 'Last movement timestamp',
    example: '2024-01-15T10:30:00Z',
    required: false,
  })
  lastMovementAt?: string;
}

/**
 * Stock balance report response.
 */
export class StockBalanceReportResponseDto extends ReportMetadataDto {
  @ApiProperty({
    description: 'Array of stock balance items',
    type: [StockBalanceItemDto],
  })
  data!: StockBalanceItemDto[];
}

/**
 * Low stock item for inventory reports.
 */
export class LowStockItemDto {
  @ApiProperty({
    description: 'Branch ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  branchId!: string;

  @ApiProperty({
    description: 'Branch name',
    example: 'Downtown Store',
  })
  branchName!: string;

  @ApiProperty({
    description: 'Branch code',
    example: 'DT01',
  })
  branchCode!: string;

  @ApiProperty({
    description: 'Product variant ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  variantId!: string;

  @ApiProperty({
    description: 'Product variant SKU',
    example: 'SKU-001',
  })
  variantSku!: string;

  @ApiProperty({
    description: 'Product variant name',
    example: 'Red T-Shirt - Medium',
  })
  variantName!: string;

  @ApiProperty({
    description: 'Product ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  productId!: string;

  @ApiProperty({
    description: 'Product SKU',
    example: 'SKU-001',
  })
  productSku!: string;

  @ApiProperty({
    description: 'Product name',
    example: 'T-Shirt',
  })
  productName!: string;

  @ApiProperty({
    description: 'Current quantity on hand',
    example: 5.0,
  })
  currentQuantity!: number;

  @ApiProperty({
    description: 'Minimum quantity threshold',
    example: 10.0,
  })
  minQuantity!: number;

  @ApiProperty({
    description: 'Quantity below minimum',
    example: 5.0,
  })
  quantityBelowMin!: number;

  @ApiProperty({
    description: 'Reorder point if set',
    example: 15.0,
    required: false,
  })
  reorderPoint?: number;

  @ApiProperty({
    description: 'Reorder quantity if set',
    example: 50.0,
    required: false,
  })
  reorderQuantity?: number;
}

/**
 * Low stock report response.
 */
export class LowStockReportResponseDto extends ReportMetadataDto {
  @ApiProperty({
    description: 'Array of low stock items',
    type: [LowStockItemDto],
  })
  data!: LowStockItemDto[];
}

/**
 * Stock movement item for inventory reports.
 */
export class StockMovementItemDto {
  @ApiProperty({
    description: 'Stock movement ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  id!: string;

  @ApiProperty({
    description: 'Branch ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  branchId!: string;

  @ApiProperty({
    description: 'Branch name',
    example: 'Downtown Store',
  })
  branchName!: string;

  @ApiProperty({
    description: 'Branch code',
    example: 'DT01',
  })
  branchCode!: string;

  @ApiProperty({
    description: 'Product variant ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  variantId!: string;

  @ApiProperty({
    description: 'Product variant SKU',
    example: 'SKU-001',
  })
  variantSku!: string;

  @ApiProperty({
    description: 'Product variant name',
    example: 'Red T-Shirt - Medium',
  })
  variantName!: string;

  @ApiProperty({
    description: 'Product ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  productId!: string;

  @ApiProperty({
    description: 'Product SKU',
    example: 'SKU-001',
  })
  productSku!: string;

  @ApiProperty({
    description: 'Product name',
    example: 'T-Shirt',
  })
  productName!: string;

  @ApiProperty({
    description: 'Movement type',
    example: 'RECEIPT',
  })
  type!: string;

  @ApiProperty({
    description: 'Quantity delta (positive for increases, negative for decreases)',
    example: 100.0,
  })
  quantityDelta!: number;

  @ApiProperty({
    description: 'Unit cost at time of movement',
    example: 15.5,
    required: false,
  })
  unitCost?: number;

  @ApiProperty({
    description: 'Total cost',
    example: 1550.0,
    required: false,
  })
  totalCost?: number;

  @ApiProperty({
    description: 'Currency',
    example: 'ETB',
  })
  currency!: string;

  @ApiProperty({
    description: 'Reference type (e.g., PURCHASE_ORDER, ADJUSTMENT)',
    example: 'PURCHASE_ORDER',
  })
  referenceType!: string;

  @ApiProperty({
    description: 'Reference ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  referenceId!: string;

  @ApiProperty({
    description: 'Reason for movement',
    example: 'Goods received',
    required: false,
  })
  reason?: string | null;

  @ApiProperty({
    description: 'When the movement occurred',
    example: '2024-01-15T10:30:00Z',
  })
  occurredAt!: string;

  @ApiProperty({
    description: 'When the movement was recorded',
    example: '2024-01-15T10:30:00Z',
  })
  recordedAt!: string;
}

/**
 * Stock movement report response.
 */
export class StockMovementReportResponseDto extends ReportMetadataDto {
  @ApiProperty({
    description: 'Array of stock movement items',
    type: [StockMovementItemDto],
  })
  data!: StockMovementItemDto[];
}

/**
 * Inventory valuation item for inventory reports.
 */
export class InventoryValuationItemDto {
  @ApiProperty({
    description: 'Branch ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  branchId!: string;

  @ApiProperty({
    description: 'Branch name',
    example: 'Downtown Store',
  })
  branchName!: string;

  @ApiProperty({
    description: 'Branch code',
    example: 'DT01',
  })
  branchCode!: string;

  @ApiProperty({
    description: 'Product variant ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  variantId!: string;

  @ApiProperty({
    description: 'Product variant SKU',
    example: 'SKU-001',
  })
  variantSku!: string;

  @ApiProperty({
    description: 'Product variant name',
    example: 'Red T-Shirt - Medium',
  })
  variantName!: string;

  @ApiProperty({
    description: 'Product ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  productId!: string;

  @ApiProperty({
    description: 'Product SKU',
    example: 'SKU-001',
  })
  productSku!: string;

  @ApiProperty({
    description: 'Product name',
    example: 'T-Shirt',
  })
  productName!: string;

  @ApiProperty({
    description: 'Valuation as of date',
    example: '2024-01-15',
  })
  asOfDate!: string;

  @ApiProperty({
    description: 'Quantity at valuation',
    example: 100.0,
  })
  quantity!: number;

  @ApiProperty({
    description: 'Unit cost',
    example: 15.5,
  })
  unitCost!: number;

  @ApiProperty({
    description: 'Total value',
    example: 1550.0,
  })
  totalValue!: number;

  @ApiProperty({
    description: 'Currency',
    example: 'ETB',
  })
  currency!: string;

  @ApiProperty({
    description: 'Valuation method',
    example: 'WEIGHTED_AVERAGE_COST',
  })
  method!: string;
}

/**
 * Inventory valuation report response.
 */
export class InventoryValuationReportResponseDto extends ReportMetadataDto {
  @ApiProperty({
    description: 'Array of inventory valuation items',
    type: [InventoryValuationItemDto],
  })
  data!: InventoryValuationItemDto[];

  @ApiProperty({
    description: 'Total inventory value across all items',
    example: 50000.0,
  })
  totalValue!: number;
}
