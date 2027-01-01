import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

export const PRODUCT_TYPES = ['STANDARD', 'VARIANT', 'SERVICE', 'BUNDLE'] as const;
export const PRODUCT_STATUSES = ['DRAFT', 'ACTIVE', 'ARCHIVED'] as const;
export const PRODUCT_STOCK_STATUSES = ['in_stock', 'low_stock', 'out_of_stock', 'all'] as const;

export class ProductVariantInputDto {
  @ApiPropertyOptional() @IsString() @IsOptional() id?: string;
  @ApiPropertyOptional({
    description:
      'Variant SKU. Optional on create — the server generates a unique SKU ' +
      'derived from the product SKU when omitted.',
  })
  @IsString()
  @IsOptional()
  @MaxLength(80)
  sku?: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(200) name!: string;
  @ApiPropertyOptional() @IsString() @IsOptional() unit?: string;
  @ApiPropertyOptional() @IsObject() @IsOptional() attributes?: Record<string, string>;
  @ApiPropertyOptional() @IsNumber() @IsOptional() @Min(0) costPrice?: number;
  @ApiPropertyOptional() @IsNumber() @IsOptional() @Min(0) sellingPrice?: number;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'ARCHIVED'] })
  @IsIn(['ACTIVE', 'ARCHIVED'])
  @IsOptional()
  status?: 'ACTIVE' | 'ARCHIVED';
}

export class CreateProductDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(200) name!: string;
  @ApiPropertyOptional() @IsString() @IsOptional() description?: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(80) sku!: string;
  @ApiPropertyOptional() @IsString() @IsOptional() categoryId?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(160) brand?: string;
  @ApiPropertyOptional({ enum: PRODUCT_TYPES })
  @IsIn(PRODUCT_TYPES)
  @IsOptional()
  productType?: (typeof PRODUCT_TYPES)[number];
  @ApiPropertyOptional({
    description: 'Retail product-type key from the industry reference catalog',
  })
  @IsString()
  @IsOptional()
  @MaxLength(80)
  productTypeKey?: string;
  @ApiProperty() @IsNumber() @Min(0) costPrice!: number;
  @ApiProperty() @IsNumber() @Min(0) sellingPrice!: number;
  @ApiPropertyOptional() @IsNumber() @Min(0) @IsOptional() compareAtPrice?: number;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(32) unit!: string;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isPerishable?: boolean;
  @ApiPropertyOptional() @IsInt() @Min(0) @IsOptional() shelfLifeDays?: number;
  @ApiPropertyOptional() @IsInt() @Min(0) @IsOptional() reorderLevel?: number;
  @ApiPropertyOptional()
  @IsObject()
  @IsOptional()
  attributes?: Record<string, string | number | boolean>;
  @ApiPropertyOptional({ type: [ProductVariantInputDto] })
  @IsArray()
  @IsOptional()
  @Type(() => ProductVariantInputDto)
  variants?: ProductVariantInputDto[];
}

export class UpdateProductDto extends CreateProductDto {}

export class ListProductsQueryDto {
  @ApiPropertyOptional() @IsString() @IsOptional() q?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() categoryId?: string;
  @ApiPropertyOptional({
    description: 'Industry product-type key from the business reference catalog',
  })
  @IsString()
  @IsOptional()
  @MaxLength(80)
  productTypeKey?: string;
  @ApiPropertyOptional({ enum: [...PRODUCT_STATUSES, 'all'] })
  @IsIn([...PRODUCT_STATUSES, 'all'])
  @IsOptional()
  status?: (typeof PRODUCT_STATUSES)[number] | 'all';
  @ApiPropertyOptional({ enum: PRODUCT_STOCK_STATUSES })
  @IsIn(PRODUCT_STOCK_STATUSES)
  @IsOptional()
  stockStatus?: (typeof PRODUCT_STOCK_STATUSES)[number];
  @ApiPropertyOptional({ description: 'Branch scope used to evaluate stockStatus' })
  @IsUUID()
  @IsOptional()
  branchId?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() sort?: string;
  @ApiPropertyOptional() @Type(() => Number) @IsInt() @Min(1) @IsOptional() page?: number;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  @IsOptional()
  pageSize?: number;
}

export class SetProductStatusDto {
  @ApiProperty({ enum: ['ACTIVE', 'ARCHIVED'] })
  @IsIn(['ACTIVE', 'ARCHIVED'])
  status!: 'ACTIVE' | 'ARCHIVED';
}

export class ProductVariantDto {
  id!: string;
  sku!: string;
  name!: string;
  status!: string;
  isDefault?: boolean;
  archivedAt?: string;
  unit?: string;
  attributes?: Record<string, string>;
  costPrice?: number;
  sellingPrice?: number;
  stockByBranch!: { branchId: string; onHand: number; reserved?: number }[];
}

export class ProductDto {
  id!: string;
  businessId!: string;
  name!: string;
  description?: string;
  sku!: string;
  categoryId?: string;
  brand?: string;
  productType!: string;
  productTypeKey?: string;
  status!: string;
  costPrice!: number;
  sellingPrice!: number;
  compareAtPrice?: number;
  currency!: string;
  unit!: string;
  isPerishable?: boolean;
  shelfLifeDays?: number;
  reorderLevel?: number;
  images!: unknown[];
  variants!: ProductVariantDto[];
  stockByBranch!: unknown[];
  attributes?: Record<string, string | number | boolean>;
  createdAt!: string;
  updatedAt!: string;
  archivedAt?: string;
}

export class ProductListDto {
  items!: ProductDto[];
  total!: number;
  page!: number;
  pageSize!: number;
}
