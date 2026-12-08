import { ApiProperty } from '@nestjs/swagger';

export class BusinessContextBusinessDto {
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
    description: 'Business slug',
    example: 'my-grocery-store',
  })
  slug!: string;

  @ApiProperty({
    description: 'Business type',
    example: 'GROCERY',
  })
  type!: string;

  @ApiProperty({
    description: 'Business status',
    example: 'ACTIVE',
  })
  status!: string;

  @ApiProperty({
    description: 'Default currency',
    example: 'ETB',
  })
  defaultCurrency!: string;

  @ApiProperty({
    description: 'Business timezone',
    example: 'Africa/Addis_Ababa',
  })
  timezone!: string;
}

export class BusinessContextMembershipDto {
  @ApiProperty({
    description: 'Membership ID',
    example: 'membership-uuid-1',
  })
  id!: string;

  @ApiProperty({
    description: 'Role code',
    example: 'OWNER',
  })
  roleCode!: string;

  @ApiProperty({
    description: 'Role name',
    example: 'Business Owner',
  })
  roleName!: string;

  @ApiProperty({
    description: 'Whether the user is the business owner',
    example: true,
  })
  isOwner!: boolean;

  @ApiProperty({
    description: 'Membership status',
    example: 'ACTIVE',
  })
  status!: string;

  @ApiProperty({
    description: 'When the user joined',
    example: '2024-01-15T10:30:00Z',
    required: false,
  })
  joinedAt?: Date | null;
}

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

export class BusinessContextDto {
  @ApiProperty({
    description: 'Business information',
    type: BusinessContextBusinessDto,
  })
  business!: BusinessContextBusinessDto;

  @ApiProperty({
    description: 'User membership information',
    type: BusinessContextMembershipDto,
  })
  membership!: BusinessContextMembershipDto;

  @ApiProperty({
    description: 'Accessible branches',
    type: [BranchSummaryDto],
  })
  branches!: BranchSummaryDto[];

  @ApiProperty({
    description: 'User permissions for this business',
    example: ['inventory.view', 'inventory.edit', 'pos.access'],
    type: [String],
  })
  permissions!: string[];
}
