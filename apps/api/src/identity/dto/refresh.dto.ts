import { IsOptional, IsString } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Refresh token may arrive via the `arp_rt` httpOnly cookie (web) or in the
 * body (desktop main-process flow). At least one must be present.
 */
export class RefreshDto {
  @ApiPropertyOptional({ description: 'Refresh token when not using the cookie transport' })
  @IsOptional()
  @IsString()
  refreshToken?: string;
}
