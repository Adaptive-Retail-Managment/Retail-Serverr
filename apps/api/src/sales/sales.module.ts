import { Module } from '@nestjs/common';
import { BusinessModule } from '../business/business.module';
import { InventoryModule } from '../inventory/inventory.module';
import { RegisterSessionsController } from './controllers/register-sessions.controller';
import { RegisterSessionsService } from './services/register-sessions.service';
import { SalesController } from './controllers/sales.controller';
import { SalesService } from './services/sales.service';

@Module({
  imports: [BusinessModule, InventoryModule],
  controllers: [SalesController, RegisterSessionsController],
  providers: [SalesService, RegisterSessionsService],
  exports: [SalesService, RegisterSessionsService],
})
export class SalesModule {}
