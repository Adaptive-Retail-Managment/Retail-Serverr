import { ApiProperty } from '@nestjs/swagger';

export class BusinessSummaryDto {
  @ApiProperty({
    description: 'Business ID',
    example: 'business-uuid-1',
  })
  id!: string;

  @ApiProperty({
    description: 'Business name',
    example: 'My Grocery Store',
  })
  name!: string;

  @ApiProperty({
    description: 'Business slug (URL-friendly identifier)',
    example: 'my-grocery-store',
  })
  slug!: string;

  @ApiProperty({
    description: 'Business type',
    example: 'GROCERY',
    enum: ['GROCERY', 'FASHION', 'PHARMACY', 'COSMETICS'],
  })
  type!: string;

  @ApiProperty({
    description: 'Business status',
    example: 'ACTIVE',
    enum: ['ACTIVE', 'SUSPENDED', 'ARCHIVED'],
  })
  status!: string;

  @ApiProperty({
    description: 'Membership ID',
    example: 'membership-uuid-1',
  })
  membershipId!: string;

  @ApiProperty({
    description: 'User role code in this business',
    example: 'OWNER',
  })
  roleCode!: string;

  @ApiProperty({
    description: 'User role name in this business',
    example: 'Business Owner',
  })
  roleName!: string;

  @ApiProperty({
    description: 'Whether the user is the business owner',
    example: true,
  })
  isOwner!: boolean;

  @ApiProperty({
    description: 'When the user joined the business',
    example: '2024-01-15T10:30:00Z',
    required: false,
  })
  joinedAt?: Date | null;
}
