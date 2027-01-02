import { Module } from '@nestjs/common';
import { BusinessModule } from '../business/business.module';
import { NotificationPreferencesModule } from '../notifications/notifications.module';
import { InventoryController } from './controllers/inventory.controller';
import { InventoryService } from './services/inventory.service';
import { StocktakeService } from './services/stocktake.service';
import { TransferService } from './services/transfer.service';
import { InventoryAccessService } from './services/inventory-access.service';
import { IdempotencyService } from './services/idempotency.service';
import { StockLedgerService } from './services/stock-ledger.service';

@Module({
  imports: [BusinessModule, NotificationPreferencesModule],
  controllers: [InventoryController],
  providers: [
    InventoryService,
    StocktakeService,
    TransferService,
    InventoryAccessService,
    IdempotencyService,
    StockLedgerService,
  ],
  exports: [
    InventoryService,
    StocktakeService,
    TransferService,
    InventoryAccessService,
    IdempotencyService,
    StockLedgerService,
  ],
})
export class InventoryModule {}
