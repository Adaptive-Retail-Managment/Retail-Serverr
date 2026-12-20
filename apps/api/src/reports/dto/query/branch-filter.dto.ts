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
  // Entity ids are uuid(7) by schema default but several services create
  // rows with randomUUID() (v4) — accept any UUID version, matching the
  // ParseUUIDPipe convention used on route params.
  @IsUUID('all', { message: 'branchId must be a valid UUID' })
  branchId?: string;
}
