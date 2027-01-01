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
  @MinLength(2, { message: 'Business name must be at least 2 characters' })
  @MaxLength(200, { message: 'Business name must be less than 200 characters' })
  name!: string;

  @ApiProperty({
    description: 'Business slug (URL-friendly identifier)',
    example: 'my-grocery-store',
  })
  @IsString()
  @IsNotEmpty()
  @MinLength(2, { message: 'Slug must be at least 2 characters' })
  @MaxLength(80, { message: 'Slug must be less than 80 characters' })
  @Matches(/^[a-z0-9-]+$/, {
    message: 'Slug must contain only lowercase letters, numbers, and hyphens',
  })
  slug!: string;

  @ApiProperty({
    description: 'Business type',
    enum: ['GROCERY', 'FASHION', 'PHARMACY', 'COSMETICS'],
    example: 'GROCERY',
  })
  @IsEnum(['GROCERY', 'FASHION', 'PHARMACY', 'COSMETICS'], {
    message: 'Business type must be one of: GROCERY, FASHION, PHARMACY, COSMETICS',
  })
  type!: 'GROCERY' | 'FASHION' | 'PHARMACY' | 'COSMETICS';

  @ApiProperty({
    description: 'Owner email',
    example: 'owner@example.com',
  })
  @IsEmail({}, { message: 'Please provide a valid email address' })
  @IsNotEmpty({ message: 'Email is required' })
  @MaxLength(254, { message: 'Email must be less than 254 characters' })
  @Matches(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, {
    message: 'Please provide a valid email address with a proper domain',
  })
  ownerEmail!: string;

  @ApiProperty({
    description: 'Owner full name (split server-side into first/last name)',
    example: 'John Doe',
  })
  @IsString({ message: 'Owner full name must be a string' })
  @IsNotEmpty({ message: 'Owner full name is required' })
  @MinLength(2, { message: 'Owner full name must be at least 2 characters' })
  @MaxLength(200, { message: 'Owner full name must be less than 200 characters' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value,
  )
  ownerFullName!: string;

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
    description: 'Owner phone (required — must be unique)',
    example: '+251911234567',
  })
  @IsString()
  @IsNotEmpty({ message: 'Phone number is required' })
  @MinLength(7, { message: 'Phone number must be at least 7 characters' })
  @MaxLength(15, { message: 'Phone number must be at most 15 characters' })
  @Matches(/^\+?[0-9]+$/, {
    message: 'Phone must contain only digits and optional + prefix',
  })
  ownerPhone!: string;

  @ApiProperty({
    description:
      'Client-generated idempotency key. When supplied, the derived business slug ' +
      'is made deterministic for this key so network retries never create a ' +
      'duplicate business — a retried request conflicts (409) instead.',
    example: 'reg-3f8a1c9e-77b2',
    required: false,
  })
  @IsOptional()
  @IsString()
  @MinLength(8, { message: 'Idempotency key must be at least 8 characters' })
  @MaxLength(120, { message: 'Idempotency key must be at most 120 characters' })
  @Matches(/^[A-Za-z0-9._-]+$/, {
    message: 'Idempotency key may only contain letters, digits, dots, underscores and hyphens',
  })
  idempotencyKey?: string;

  @ApiProperty({
    description: 'Default branch name',
    example: 'Head Office',
  })
  @IsString()
  @IsNotEmpty({ message: 'Branch name is required' })
  @MinLength(2, { message: 'Branch name must be at least 2 characters' })
  @MaxLength(200, { message: 'Branch name must be less than 200 characters' })
  defaultBranchName!: string;

  @ApiProperty({
    description: 'Default branch code',
    example: 'HO01',
  })
  @IsString()
  @IsNotEmpty({ message: 'Branch code is required' })
  @MinLength(2, { message: 'Branch code must be at least 2 characters' })
  @MaxLength(32, { message: 'Branch code must be less than 32 characters' })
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
  @MaxLength(3, { message: 'Currency code must be 3 characters' })
  @Matches(/^[A-Z]{3}$/, { message: 'Currency must be a valid 3-letter ISO code' })
  defaultCurrency?: string;

  @ApiProperty({
    description: 'Timezone',
    example: 'Africa/Addis_Ababa',
    required: false,
  })
  @IsString()
  @IsOptional()
  @MaxLength(64, { message: 'Timezone must be less than 64 characters' })
  timezone?: string;

  @ApiProperty({
    description: 'Selected subscription plan code',
    example: 'growth',
  })
  @IsString()
  @IsNotEmpty({ message: 'Plan code is required' })
  @MaxLength(40, { message: 'Plan code must be less than 40 characters' })
  planCode!: string;

  @ApiProperty({
    description: 'Billing cycle',
    enum: ['MONTHLY', 'ANNUAL'],
    example: 'MONTHLY',
  })
  @IsEnum(['MONTHLY', 'ANNUAL'], {
    message: 'Billing cycle must be either MONTHLY or ANNUAL',
  })
  billingCycle!: 'MONTHLY' | 'ANNUAL';
}
