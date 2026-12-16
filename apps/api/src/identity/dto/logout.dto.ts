import { IsOptional, IsString } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

/** Logout revokes the session identified by the `arp_rt` cookie or body token. */
export class LogoutDto {
  @ApiPropertyOptional({ description: 'Refresh token when not using the cookie transport' })
  @IsOptional()
  @IsString()
  refreshToken?: string;
}
