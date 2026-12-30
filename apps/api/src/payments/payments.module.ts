import { Module } from '@nestjs/common';
import { BusinessModule } from '../business/business.module';
import { PaymentsController } from './payments.controller';
import { SubscriptionController } from './subscription.controller';
import { PaymentsService } from './payments.service';
import { SubscriptionLifecycleService } from './subscription-lifecycle.service';
import { ChapaProvider } from './chapa.provider';

@Module({
  imports: [BusinessModule],
  controllers: [PaymentsController, SubscriptionController],
  // MultiBusinessDiscountService is provided+exported by BusinessModule so
  // both the payments flow and /api/v1/me/* share one instance.
  providers: [PaymentsService, SubscriptionLifecycleService, ChapaProvider],
})
export class PaymentsModule {}
