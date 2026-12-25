import { ApiProperty } from '@nestjs/swagger';
import { IsOptional } from 'class-validator';

/**
 * Platform settings are scalar JSON values only. The DTO cannot express the
 * per-key type union, so `value` is only marked present here — the service
 * enforces the whitelisted key's exact type (boolean / number / number|null)
 * before persisting, and rejects anything else with 400.
 */
export class UpdatePlatformSettingDto {
  @ApiProperty({
    description: 'New scalar value for the setting (string, number, boolean or null)',
    oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }, { type: 'null' }],
  })
  @IsOptional()
  value!: unknown;
}
