import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsOptional, IsPositive, Max } from 'class-validator';
import { Type } from 'class-transformer';

/**
 * DTO for pagination in report endpoints.
 * Provides pagination controls with sensible defaults and limits.
 */
export class PaginationQueryDto {
  @ApiProperty({
    description: 'Page number (1-indexed)',
    example: 1,
    default: 1,
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'page must be an integer' })
  @IsPositive({ message: 'page must be greater than 0' })
  page?: number = 1;

  @ApiProperty({
    description: 'Number of items per page (max 100)',
    example: 20,
    default: 20,
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit must be an integer' })
  @IsPositive({ message: 'limit must be greater than 0' })
  @Max(100, { message: 'limit cannot exceed 100' })
  limit?: number = 20;
}
