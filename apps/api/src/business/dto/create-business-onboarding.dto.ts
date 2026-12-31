import { ApiProperty } from '@nestjs/swagger';
import {
  IsEmail,
  IsNotEmpty,
  IsString,
  MinLength,
  IsOptional,
  MaxLength,
  IsEnum,
  Matches,
} from 'class-validator';
import { Transform } from 'class-transformer';
import {
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_POLICY_PATTERN,
  PASSWORD_POLICY_MESSAGE,
} from '../../common/password-policy';

export class CreateBusinessOnboardingDto {
  @ApiProperty({
    description: 'Business name',
    example: 'My Grocery Store',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name!: string;

  @ApiProperty({
    description: 'Business slug (URL-friendly identifier)',
    example: 'my-grocery-store',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  @Matches(/^[a-z0-9-]+$/, {
    message: 'Slug must contain only lowercase letters, numbers, and hyphens',
  })
  slug!: string;

  @ApiProperty({
    description: 'Business type',
    enum: ['GROCERY', 'FASHION', 'PHARMACY', 'COSMETICS'],
    example: 'GROCERY',
  })
  @IsEnum(['GROCERY', 'FASHION', 'PHARMACY', 'COSMETICS'])
  type!: 'GROCERY' | 'FASHION' | 'PHARMACY' | 'COSMETICS';

  @ApiProperty({
    description: 'Owner email',
    example: 'owner@example.com',
  })
  @IsEmail()
  @IsNotEmpty()
  ownerEmail!: string;

  @ApiProperty({
    description: 'Owner first name',
    example: 'John',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  ownerFirstName!: string;

  @ApiProperty({
    description: 'Owner last name',
    example: 'Doe',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  ownerLastName!: string;

  @ApiProperty({
    description: 'Owner password',
    example: 'SecurePassword123!',
  })
  @IsString()
  @IsNotEmpty({ message: 'Password is required' })
  @MinLength(PASSWORD_MIN_LENGTH, {
    message: `Password must be at least ${PASSWORD_MIN_LENGTH} characters`,
  })
  @MaxLength(PASSWORD_MAX_LENGTH, {
    message: `Password must be at most ${PASSWORD_MAX_LENGTH} characters`,
  })
  @Matches(PASSWORD_POLICY_PATTERN, { message: PASSWORD_POLICY_MESSAGE })
  ownerPassword!: string;

  @ApiProperty({
    description: 'Owner phone (required)',
    example: '+251911234567',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  @Matches(/^\+?[0-9]{10,15}$/, {
    message: 'Phone must be a valid international phone number',
  })
  ownerPhone!: string;

  @ApiProperty({
    description: 'Default branch name',
    example: 'Head Office',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  defaultBranchName!: string;

  @ApiProperty({
    description: 'Default branch code',
    example: 'HO01',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  @Matches(/^[A-Z0-9-]+$/, {
    message: 'Branch code must contain only uppercase letters, numbers, and hyphens',
  })
  defaultBranchCode!: string;

  @ApiProperty({
    description: 'Default currency',
    example: 'ETB',
    required: false,
  })
  @IsString()
  @IsOptional()
  @MaxLength(3)
  defaultCurrency?: string;

  @ApiProperty({
    description: 'Timezone',
    example: 'Africa/Addis_Ababa',
    required: false,
  })
  @IsString()
  @IsOptional()
  @MaxLength(64)
  timezone?: string;

  @ApiProperty({
    description: 'Selected subscription plan code',
    example: 'growth',
  })
  @IsString()
  @IsNotEmpty()
  planCode!: string;

  @ApiProperty({
    description: 'Billing cycle',
    enum: ['MONTHLY', 'ANNUAL'],
    example: 'MONTHLY',
  })
  @IsEnum(['MONTHLY', 'ANNUAL'])
  billingCycle!: 'MONTHLY' | 'ANNUAL';
}
