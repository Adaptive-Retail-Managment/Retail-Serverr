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

  @ApiProperty({ required: false, nullable: true })
  addressLine1?: string | null;

  @ApiProperty({ required: false, nullable: true })
  addressLine2?: string | null;

  @ApiProperty({ required: false, nullable: true })
  city?: string | null;

  @ApiProperty({ required: false, nullable: true })
  region?: string | null;

  @ApiProperty({ required: false, nullable: true })
  phone?: string | null;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;

  @ApiProperty({ required: false, nullable: true })
  archivedAt?: Date | null;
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
