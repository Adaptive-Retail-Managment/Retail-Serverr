import { Module } from '@nestjs/common';
import { BusinessModule } from '../business/business.module';
import { InventoryModule } from '../inventory/inventory.module';
import { PurchasingController } from './controllers/purchasing.controller';
import { PurchasingService } from './services/purchasing.service';

@Module({
  imports: [BusinessModule, InventoryModule],
  controllers: [PurchasingController],
  providers: [PurchasingService],
  exports: [PurchasingService],
})
export class PurchasingModule {}
