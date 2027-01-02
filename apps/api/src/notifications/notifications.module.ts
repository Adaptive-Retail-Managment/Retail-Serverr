import { Module } from '@nestjs/common';
import { NotificationPreferencesController } from './notification-preferences.controller';
import { NotificationPreferencesService } from './notification-preferences.service';
import { NotificationService } from './notification.service';
import { NotificationController } from './notification.controller';
import { DatabaseModule } from '../database/prisma.module';
import { EmailModule } from '../email/email.module';

@Module({
  imports: [DatabaseModule, EmailModule],
  controllers: [NotificationPreferencesController, NotificationController],
  providers: [NotificationPreferencesService, NotificationService],
  exports: [NotificationPreferencesService, NotificationService],
})
export class NotificationPreferencesModule {}
