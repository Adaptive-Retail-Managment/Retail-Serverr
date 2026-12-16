import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

/**
 * DTO for optional branch filtering in reports.
 * When not provided, reports aggregate across all accessible branches.
 */
export class BranchFilterQueryDto {
  @ApiProperty({
    description: 'Optional branch ID to filter reports to a specific branch',
    example: '123e4567-e89b-12d3-a456-426614174000',
    required: false,
  })
  @IsOptional()
  @IsUUID('7', { message: 'branchId must be a valid UUID v7' })
  branchId?: string;
}
