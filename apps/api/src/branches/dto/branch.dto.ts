import { ApiProperty } from '@nestjs/swagger';

export class BranchDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  businessId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty({ required: false })
  addressLine1?: string;

  @ApiProperty({ required: false })
  addressLine2?: string;

  @ApiProperty({ required: false })
  city?: string;

  @ApiProperty({ required: false })
  region?: string;

  @ApiProperty({ required: false })
  phone?: string;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;

  @ApiProperty({ required: false })
  archivedAt?: Date;
}

export class BranchDetailDto extends BranchDto {
  @ApiProperty({ description: 'Number of assigned employees' })
  employeeCount!: number;

  @ApiProperty({ description: 'Number of active register sessions' })
  activeSessions!: number;

  @ApiProperty({ description: 'Total sales count (lifetime)' })
  salesCount!: number;

  @ApiProperty({ description: 'Last activity timestamp', required: false })
  lastActivityAt?: Date;
}
