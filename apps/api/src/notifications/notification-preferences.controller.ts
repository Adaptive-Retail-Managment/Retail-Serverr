import { Controller, Get, Post, Body, UseGuards, Req, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { NotificationPreferencesService } from './notification-preferences.service';
import { UpdateNotificationPreferenceDto } from './dto/notification-preference.dto';

interface AuthenticatedRequest {
  user: { userId: string };
}

@ApiTags('notifications')
@Controller('api/v1/notifications/preferences')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class NotificationPreferencesController {
  constructor(private readonly notificationPreferencesService: NotificationPreferencesService) {}

  @Get()
  @ApiOperation({ summary: 'Get current user notification preferences' })
  @ApiResponse({ status: 200, description: 'Preferences retrieved' })
  @ApiResponse({ status: 401, description: 'Missing or invalid token' })
  async getPreferences(@Req() req: AuthenticatedRequest) {
    const preferences = await this.notificationPreferencesService.getUserPreferences(
      req.user.userId,
    );
    return preferences.map((p) => ({
      id: p.id,
      channel: p.channel,
      category: p.category,
      isEnabled: p.isEnabled,
      updatedAt: p.updatedAt.toISOString(),
    }));
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update a notification preference' })
  @ApiResponse({ status: 200, description: 'Preference updated' })
  @ApiResponse({ status: 400, description: 'Invalid channel or category' })
  @ApiResponse({ status: 401, description: 'Missing or invalid token' })
  async updatePreference(
    @Req() req: AuthenticatedRequest,
    @Body() dto: UpdateNotificationPreferenceDto,
  ) {
    const preference = await this.notificationPreferencesService.updatePreference(
      req.user.userId,
      dto.channel,
      dto.category,
      dto.isEnabled,
    );
    return {
      id: preference.id,
      channel: preference.channel,
      category: preference.category,
      isEnabled: preference.isEnabled,
      updatedAt: preference.updatedAt.toISOString(),
    };
  }

  @Post('reset')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset all notification preferences to defaults' })
  @ApiResponse({ status: 200, description: 'Preferences reset to defaults' })
  @ApiResponse({ status: 401, description: 'Missing or invalid token' })
  async resetToDefaults(@Req() req: AuthenticatedRequest) {
    const preferences = await this.notificationPreferencesService.resetToDefaults(req.user.userId);
    return preferences.map((p) => ({
      id: p.id,
      channel: p.channel,
      category: p.category,
      isEnabled: p.isEnabled,
      updatedAt: p.updatedAt.toISOString(),
    }));
  }
}
