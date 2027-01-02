import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsUUID,
  IsOptional,
  IsNotEmpty,
  MinLength,
  MaxLength,
  Matches,
} from 'class-validator';
import {
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_POLICY_PATTERN,
  PASSWORD_POLICY_MESSAGE,
} from '../../common/password-policy';

export class AcceptInvitationDto {
  @ApiProperty({ description: 'Invitation token from email link' })
  @IsString()
  token!: string;

  @ApiProperty({ description: 'User ID (if already logged in)' })
  @IsOptional()
  @IsUUID()
  userId?: string;
}

export class ValidateInvitationDto {
  @ApiProperty({ description: 'Invitation token from email link' })
  @IsString()
  token!: string;
}

/**
 * Public invite acceptance — creates the user account (password only; the
 * display name comes from the linked employee record) and accepts the
 * invitation in one step. Used by the dedicated accept-invitation page.
 */
export class SetupInvitationDto {
  @ApiProperty({ description: 'Invitation token from email link' })
  @IsString()
  @IsNotEmpty()
  token!: string;

  @ApiProperty({
    description: 'Password for the new account',
    example: 'SecurePassword123!',
  })
  @IsString()
  @IsNotEmpty()
  @MinLength(PASSWORD_MIN_LENGTH, {
    message: `Password must be at least ${PASSWORD_MIN_LENGTH} characters`,
  })
  @MaxLength(PASSWORD_MAX_LENGTH, {
    message: `Password must be at most ${PASSWORD_MAX_LENGTH} characters`,
  })
  @Matches(PASSWORD_POLICY_PATTERN, { message: PASSWORD_POLICY_MESSAGE })
  password!: string;

  @ApiPropertyOptional({
    description:
      'Display name fallback when no employee record exists for the invite email',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  fullName?: string;
}

export class InvitationInfoResponseDto {
  @ApiProperty() businessId!: string;
  @ApiProperty() businessName!: string;
  @ApiProperty() roleCode!: string;
  @ApiProperty() roleName!: string;
  @ApiProperty() email!: string;
  @ApiProperty() expiresAt!: string;
  @ApiProperty() requiresRegistration!: boolean;
  @ApiProperty() requiresLogin!: boolean;
  @ApiProperty() branchIds!: string[];
  @ApiPropertyOptional({ description: 'Linked employee display name, when known' })
  employeeName?: string;
  @ApiPropertyOptional({ description: 'Auto-generated employee code, when known' })
  employeeCode?: string;
}
