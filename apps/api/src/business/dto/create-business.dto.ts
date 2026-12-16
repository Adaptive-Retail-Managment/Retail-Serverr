import {
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const BUSINESS_TYPES = ['GROCERY', 'FASHION', 'PHARMACY', 'COSMETICS'] as const;
export type BusinessTypeValue = (typeof BUSINESS_TYPES)[number];

export class FirstBranchDto {
  @ApiProperty({ example: 'Main Branch' })
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  name!: string;

  @ApiProperty({ example: 'MAIN' })
  @IsString()
  @MinLength(2)
  @MaxLength(32)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, {
    message: 'Branch code may only contain letters, digits, dashes and underscores',
  })
  code!: string;
}

export class CreateBusinessDto {
  @ApiProperty({ example: 'Selam Mart' })
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  name!: string;

  @ApiProperty({ enum: BUSINESS_TYPES, example: 'GROCERY' })
  @IsIn(BUSINESS_TYPES)
  businessType!: BusinessTypeValue;

  @ApiPropertyOptional({ example: 'ETB', default: 'ETB' })
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(3)
  currency?: string;

  @ApiPropertyOptional({ example: 'Africa/Addis_Ababa' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiProperty({ type: FirstBranchDto })
  @IsObject()
  @ValidateNested()
  @Type(() => FirstBranchDto)
  firstBranch!: FirstBranchDto;
}
