import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsBoolean } from 'class-validator';

export class UpdateNotificationPreferenceDto {
  @ApiProperty({ description: 'Notification channel (IN_APP, EMAIL, SMS)' })
  @IsString()
  channel!: string;

  @ApiProperty({
    description: 'Notification category (e.g., low_stock, sales_summary, subscription)',
  })
  @IsString()
  category!: string;

  @ApiProperty({ description: 'Whether the notification is enabled' })
  @IsBoolean()
  isEnabled!: boolean;
}

export class NotificationPreferenceResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  channel!: string;

  @ApiProperty()
  category!: string;

  @ApiProperty()
  isEnabled!: boolean;

  @ApiProperty()
  updatedAt!: string;
}
