import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString } from 'class-validator';
import { AuthService } from '../services/auth.service';

const SUPPORTED = AuthService.SUPPORTED_LOCALES;

export class UpdateLocaleDto {
  @ApiProperty({
    description: 'Preferred UI language (BCP-47-ish code)',
    example: 'am',
    enum: SUPPORTED,
  })
  @IsString()
  @IsNotEmpty()
  @IsIn(SUPPORTED)
  locale!: string;
}
