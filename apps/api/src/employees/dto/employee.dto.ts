import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

const EMPLOYEE_STATUSES = ['ACTIVE', 'ON_LEAVE', 'SUSPENDED', 'TERMINATED'] as const;
const MANAGEABLE_STATUSES = ['ACTIVE', 'SUSPENDED', 'TERMINATED'] as const;

export class EmployeeQueryDto {
  @ApiPropertyOptional({ description: 'Free-text search over name, code and email' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional({ enum: EMPLOYEE_STATUSES })
  @IsOptional()
  @IsIn(EMPLOYEE_STATUSES)
  status?: (typeof EMPLOYEE_STATUSES)[number];
}

export class CreateEmployeeDto {
  @ApiProperty({ example: 'Aster Bekele' })
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  fullName!: string;

  @ApiPropertyOptional({ example: 'EMP-001' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  employeeCode?: string;

  @ApiPropertyOptional({ example: '+251911000001' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;

  @ApiPropertyOptional({ example: 'aster@business.example' })
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional({ example: '2025-01-15' })
  @IsOptional()
  @IsDateString()
  hiredAt?: string;

  @ApiPropertyOptional({ type: [String], description: 'Branch ids to assign' })
  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  branchIds?: string[];
}

export class UpdateEmployeeDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  fullName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  hiredAt?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  branchIds?: string[];
}

export class EmployeeStatusDto {
  @ApiProperty({ enum: MANAGEABLE_STATUSES })
  @IsIn(MANAGEABLE_STATUSES)
  status!: (typeof MANAGEABLE_STATUSES)[number];
}

export class CreateInvitationDto {
  @ApiPropertyOptional({
    description: 'Existing employee record to attach the digital role to',
  })
  @IsOptional()
  @IsUUID('all')
  employeeId?: string;

  @ApiProperty({ example: 'Hanna Tadesse' })
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  fullName!: string;

  @ApiProperty({ example: 'hanna@business.example' })
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ example: 'MANAGER', description: 'Role code to grant on acceptance' })
  @IsString()
  @MaxLength(40)
  roleCode!: string;

  @ApiProperty({ type: [String], description: 'Branch IDs to assign on acceptance' })
  @IsArray()
  @IsUUID('all', { each: true })
  branchIds!: string[];

  @ApiPropertyOptional({
    description:
      'When false, the invitation is recorded as pending without sending the email — ' +
      'the email goes out later via the resend endpoint.',
  })
  @IsOptional()
  @IsBoolean()
  sendEmail?: boolean;
}

export class EmployeeResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() businessId!: string;
  @ApiProperty() employeeCode!: string;
  @ApiProperty() fullName!: string;
  @ApiPropertyOptional() phone?: string;
  @ApiPropertyOptional() email?: string;
  @ApiProperty({ enum: EMPLOYEE_STATUSES }) status!: string;
  @ApiPropertyOptional() hiredAt?: string;
  @ApiProperty() createdAt!: string;
  @ApiProperty() updatedAt!: string;
  @ApiPropertyOptional({ description: 'Role code when the employee has a linked account' })
  roleCode?: string;
  @ApiProperty({ type: [Object] }) branches!: { id: string; name: string }[];
}

export class PendingInvitationResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() email!: string;
  @ApiProperty() roleCode!: string;
  @ApiProperty({ type: [String] }) branchIds!: string[];
  @ApiProperty() expiresAt!: string;
  @ApiProperty() createdAt!: string;
}

export class InvitationResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() email!: string;
  @ApiProperty() roleCode!: string;
  @ApiProperty({ enum: ['PENDING', 'ACCEPTED', 'EXPIRED', 'REVOKED'] }) status!: string;
  @ApiProperty() expiresAt!: string;
}
