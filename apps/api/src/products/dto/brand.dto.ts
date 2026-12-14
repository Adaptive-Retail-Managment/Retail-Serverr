import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsOptional, MaxLength, Matches } from 'class-validator';

export enum BrandStatus {
  ACTIVE = 'ACTIVE',
  ARCHIVED = 'ARCHIVED',
}

/**
 * DTO for creating a new brand
 */
export class CreateBrandDto {
  @ApiProperty({
    description: 'Brand code (unique per business)',
    example: 'NIKE',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  @Matches(/^[A-Z0-9_-]+$/, {
    message: 'Brand code must contain only uppercase letters, numbers, underscores, and hyphens',
  })
  code!: string;

  @ApiProperty({
    description: 'Brand name',
    example: 'Nike',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name!: string;
}

/**
 * DTO for updating a brand
 */
export class UpdateBrandDto {
  @ApiProperty({
    description: 'Brand name',
    example: 'Nike',
    required: false,
  })
  @IsString()
  @IsOptional()
  @MaxLength(160)
  name?: string;
}

/**
 * DTO for archiving a brand
 */
export class ArchiveBrandDto {
  @ApiProperty({
    description: 'Archive status',
    example: true,
  })
  archived!: boolean;
}

/**
 * Response DTO for a brand
 */
export class BrandDto {
  @ApiProperty({
    description: 'Brand ID',
    example: 'brand-uuid-1',
  })
  id!: string;

  @ApiProperty({
    description: 'Business ID',
    example: 'business-uuid-1',
  })
  businessId!: string;

  @ApiProperty({
    description: 'Brand code (unique per business)',
    example: 'NIKE',
  })
  code!: string;

  @ApiProperty({
    description: 'Brand name',
    example: 'Nike',
  })
  name!: string;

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
}

/**
 * Query DTO for listing brands
 */
export class ListBrandsQueryDto {
  @ApiProperty({
    description: 'Include archived brands',
    example: false,
    required: false,
  })
  @IsOptional()
  includeArchived?: boolean = false;

  @ApiProperty({
    description: 'Search term for brand name or code',
    example: 'Nike',
    required: false,
  })
  @IsString()
  @IsOptional()
  search?: string;
}
