import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { NotificationChannel } from '@prisma/client';

@Injectable()
export class NotificationPreferencesService {
  private readonly logger = new Logger(NotificationPreferencesService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Get all notification preferences for a user
   */
  async getUserPreferences(userId: string) {
    return this.prisma.notificationPreference.findMany({
      where: { userId },
      orderBy: [{ channel: 'asc' }, { category: 'asc' }],
    });
  }

  /**
   * Update a single notification preference
   * Creates the preference if it doesn't exist
   */
  async updatePreference(
    userId: string,
    channel: string,
    category: string,
    isEnabled: boolean,
  ) {
    // Validate channel
    const validChannels = ['IN_APP', 'EMAIL', 'SMS'];
    if (!validChannels.includes(channel)) {
      throw new BadRequestException(`Invalid notification channel: ${channel}`);
    }

    // Validate category (basic validation - could be extended)
    const validCategories = [
      'low_stock',
      'sales_summary',
      'subscription',
      'employee_invitation',
      'business_update',
      'payment',
    ];
    if (!validCategories.includes(category)) {
      throw new BadRequestException(`Invalid notification category: ${category}`);
    }

    // Upsert the preference
    const preference = await this.prisma.notificationPreference.upsert({
      where: {
        userId_channel_category: {
          userId,
          channel: channel as NotificationChannel,
          category,
        },
      },
      create: {
        userId,
        channel: channel as NotificationChannel,
        category,
        isEnabled,
      },
      update: {
        isEnabled,
      },
    });

    this.logger.log(
      `Notification preference updated for user ${userId}: ${channel}/${category} = ${isEnabled}`,
    );

    return preference;
  }

  /**
   * Reset all notification preferences to default (enabled)
   */
  async resetToDefaults(userId: string) {
    // Delete all existing preferences
    await this.prisma.notificationPreference.deleteMany({
      where: { userId },
    });

    // Create default preferences for all channels and categories
    const defaultChannels = ['IN_APP', 'EMAIL'];
    const defaultCategories = [
      'low_stock',
      'sales_summary',
      'subscription',
      'employee_invitation',
      'business_update',
      'payment',
    ];

    const preferences = [];
    for (const channel of defaultChannels) {
      for (const category of defaultCategories) {
        const pref = await this.prisma.notificationPreference.create({
          data: {
            userId,
            channel: channel as NotificationChannel,
            category,
            isEnabled: true,
          },
        });
        preferences.push(pref);
      }
    }

    this.logger.log(`Reset notification preferences to defaults for user ${userId}`);

    return preferences;
  }
}
