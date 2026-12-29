import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsOptional, IsNotEmpty, MaxLength } from 'class-validator';

export class UpdateBranchDto {
  @ApiProperty({ description: 'Branch name', required: false })
  @IsString()
  @IsOptional()
  @IsNotEmpty()
  @MaxLength(200)
  name?: string;

  @ApiProperty({ description: 'Address line 1', required: false })
  @IsString()
  @IsOptional()
  @MaxLength(200)
  addressLine1?: string;

  @ApiProperty({ description: 'Address line 2', required: false })
  @IsString()
  @IsOptional()
  @MaxLength(200)
  addressLine2?: string;

  @ApiProperty({ description: 'City', required: false })
  @IsString()
  @IsOptional()
  @MaxLength(100)
  city?: string;

  @ApiProperty({ description: 'Region/State', required: false })
  @IsString()
  @IsOptional()
  @MaxLength(100)
  region?: string;

  @ApiProperty({ description: 'Phone number', required: false })
  @IsString()
  @IsOptional()
  @MaxLength(32)
  phone?: string;
}
