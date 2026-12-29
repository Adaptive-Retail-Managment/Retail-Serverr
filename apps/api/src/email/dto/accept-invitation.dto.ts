import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsUUID, IsOptional } from 'class-validator';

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
}
