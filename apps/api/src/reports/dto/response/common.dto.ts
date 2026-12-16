import { ApiProperty } from '@nestjs/swagger';

/**
 * Standard pagination metadata for report responses.
 */
export class PaginationMetaDto {
  @ApiProperty({
    description: 'Current page number (1-indexed)',
    example: 1,
  })
  page!: number;

  @ApiProperty({
    description: 'Number of items per page',
    example: 20,
  })
  limit!: number;

  @ApiProperty({
    description: 'Total number of items across all pages',
    example: 150,
  })
  total!: number;

  @ApiProperty({
    description: 'Total number of pages',
    example: 8,
  })
  totalPages!: number;

  @ApiProperty({
    description: 'Whether there is a next page',
    example: true,
  })
  hasNext!: boolean;

  @ApiProperty({
    description: 'Whether there is a previous page',
    example: false,
  })
  hasPrevious!: boolean;
}

/**
 * Standard paginated response wrapper.
 */
export class PaginatedResponseDto<T> {
  @ApiProperty({
    description: 'Array of items for the current page',
  })
  data!: T[];

  @ApiProperty({
    description: 'Pagination metadata',
    type: PaginationMetaDto,
  })
  meta!: PaginationMetaDto;
}

/**
 * Base response DTO for reports with metadata.
 */
export class ReportMetadataDto {
  @ApiProperty({
    description: 'ISO 8601 timestamp when the report was generated',
    example: '2024-01-15T10:30:00Z',
  })
  generatedAt!: string;

  @ApiProperty({
    description: 'Currency used for monetary values',
    example: 'ETB',
  })
  currency!: string;

  @ApiProperty({
    description: 'Business timezone for date calculations',
    example: 'Africa/Addis_Ababa',
  })
  timezone!: string;

  @ApiProperty({
    description: 'Whether the report contains actual data (false if no data available)',
    example: true,
  })
  hasData!: boolean;
}
