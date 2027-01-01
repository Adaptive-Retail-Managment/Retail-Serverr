import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsOptional, MaxLength, IsNumber, Min } from 'class-validator';

export enum CategoryStatus {
  ACTIVE = 'ACTIVE',
  ARCHIVED = 'ARCHIVED',
}

/**
 * DTO for creating a new category
 */
export class CreateCategoryDto {
  @ApiProperty({
    description: 'Category slug (URL-friendly identifier)',
    example: 'electronics',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  slug!: string;

  @ApiProperty({
    description: 'Category name',
    example: 'Electronics',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name!: string;

  @ApiProperty({
    description: 'Parent category ID (for hierarchical categories)',
    example: 'parent-uuid-1',
    required: false,
  })
  @IsString()
  @IsOptional()
  parentId?: string;

  @ApiProperty({
    description: 'Sort order for display',
    example: 1,
    required: false,
  })
  @IsNumber()
  @IsOptional()
  @Min(0)
  sortOrder?: number = 0;
}

/**
 * DTO for updating a category
 */
export class UpdateCategoryDto {
  @ApiProperty({
    description: 'Category name',
    example: 'Electronics',
    required: false,
  })
  @IsString()
  @IsOptional()
  @MaxLength(160)
  name?: string;

  @ApiProperty({
    description: 'Parent category ID (for hierarchical categories). Send null to clear the parent.',
    example: 'parent-uuid-1',
    required: false,
    nullable: true,
  })
  @IsString()
  @IsOptional()
  parentId?: string | null;

  @ApiProperty({
    description: 'Sort order for display',
    example: 1,
    required: false,
  })
  @IsNumber()
  @IsOptional()
  @Min(0)
  sortOrder?: number;
}

/**
 * DTO for archiving a category
 */
export class ArchiveCategoryDto {
  @ApiProperty({
    description: 'Archive status',
    example: true,
  })
  archived!: boolean;
}

/**
 * Response DTO for a category
 */
export class CategoryDto {
  @ApiProperty({
    description: 'Category ID',
    example: 'category-uuid-1',
  })
  id!: string;

  @ApiProperty({
    description: 'Business ID',
    example: 'business-uuid-1',
  })
  businessId!: string;

  @ApiProperty({
    description: 'Parent category ID',
    example: 'parent-uuid-1',
    required: false,
  })
  parentId?: string | null;

  @ApiProperty({
    description: 'Category slug (URL-friendly identifier)',
    example: 'electronics',
  })
  slug!: string;

  @ApiProperty({
    description: 'Category name',
    example: 'Electronics',
  })
  name!: string;

  @ApiProperty({
    description: 'Category path (hierarchical representation)',
    example: 'Electronics > Phones > Smartphones',
    required: false,
  })
  path?: string | null;

  @ApiProperty({
    description: 'Sort order for display',
    example: 1,
  })
  sortOrder!: number;

  @ApiProperty({
    description: 'Category status',
    example: 'ACTIVE',
    enum: ['ACTIVE', 'ARCHIVED'],
  })
  status!: CategoryStatus;

  @ApiProperty({
    description: 'Archive timestamp',
    example: '2024-01-15T10:30:00Z',
    required: false,
  })
  archivedAt?: Date | null;

  @ApiProperty({
    description: 'Creation timestamp',
    example: '2024-01-15T10:30:00Z',
  })
  createdAt!: Date;

  @ApiProperty({
    description: 'Last update timestamp',
    example: '2024-01-15T10:30:00Z',
  })
  updatedAt!: Date;

  @ApiProperty({
    description: 'Child categories',
    type: [CategoryDto],
    required: false,
  })
  children?: CategoryDto[];
}

/**
 * Query DTO for listing categories
 */
export class ListCategoriesQueryDto {
  @ApiProperty({
    description: 'Include archived categories',
    example: false,
    required: false,
  })
  @IsOptional()
  includeArchived?: boolean = false;

  @ApiProperty({
    description: 'Parent category ID filter',
    example: 'parent-uuid-1',
    required: false,
  })
  @IsString()
  @IsOptional()
  parentId?: string;

  @ApiProperty({
    description: 'Include children in response',
    example: true,
    required: false,
  })
  @IsOptional()
  includeChildren?: boolean = false;
}
