import { ApiProperty } from '@nestjs/swagger';

export class BranchSummaryDto {
  @ApiProperty({
    description: 'Branch ID',
    example: 'branch-uuid-1',
  })
  id!: string;

  @ApiProperty({
    description: 'Business ID',
    example: 'business-uuid-1',
  })
  businessId!: string;

  @ApiProperty({
    description: 'Branch name',
    example: 'Downtown Store',
  })
  name!: string;

  @ApiProperty({
    description: 'Branch code',
    example: 'DT01',
  })
  code!: string;

  @ApiProperty({
    description: 'Whether the branch is active',
    example: true,
  })
  isActive!: boolean;
}
