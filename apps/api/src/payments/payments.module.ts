import { Module } from '@nestjs/common';
import { BusinessModule } from '../business/business.module';
import { NotificationPreferencesModule } from '../notifications/notifications.module';
import { PaymentsController } from './payments.controller';
import { SubscriptionController } from './subscription.controller';
import { PaymentsService } from './payments.service';
import { SubscriptionLifecycleService } from './subscription-lifecycle.service';
import { ChapaProvider } from './chapa.provider';

@Module({
  imports: [BusinessModule, NotificationPreferencesModule],
  controllers: [PaymentsController, SubscriptionController],
  providers: [PaymentsService, SubscriptionLifecycleService, ChapaProvider],
})
export class PaymentsModule {}
