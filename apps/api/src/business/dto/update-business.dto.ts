import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsOptional, IsNotEmpty, MaxLength, IsEmail } from 'class-validator';

export class UpdateBusinessDto {
  @ApiProperty({ description: 'Business name', required: false })
  @IsString()
  @IsOptional()
  @IsNotEmpty()
  @MaxLength(200)
  name?: string;

  @ApiProperty({ description: 'Business description', required: false })
  @IsString()
  @IsOptional()
  @MaxLength(1000)
  description?: string;

  @ApiProperty({ description: 'Contact phone', required: false })
  @IsString()
  @IsOptional()
  @MaxLength(32)
  phone?: string;

  @ApiProperty({ description: 'Contact email', required: false })
  @IsString()
  @IsOptional()
  @IsEmail()
  @MaxLength(200)
  email?: string;

  @ApiProperty({ description: 'Address', required: false })
  @IsString()
  @IsOptional()
  @MaxLength(500)
  address?: string;
}
