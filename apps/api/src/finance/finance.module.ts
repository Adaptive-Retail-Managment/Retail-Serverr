import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { BusinessModule } from '../business/business.module';
import { DatabaseModule } from '../database/prisma.module';
import { EntitlementsModule } from '../entitlements/entitlements.module';
import { InventoryModule } from '../inventory/inventory.module';
import { ExpensesController } from './controllers/expenses.controller';
import { FinanceController, FinanceReportsController } from './controllers/finance.controller';
import { MoneyController } from './controllers/money.controller';
import { ExpensesService } from './services/expenses.service';
import { ExpenseReceiptService } from './services/expense-receipt.service';
import { FinanceService } from './services/finance.service';
import { MoneyService } from './services/money.service';

@Module({
  imports: [
    IdentityModule,
    BusinessModule,
    DatabaseModule,
    EntitlementsModule,
    InventoryModule,
  ],
  controllers: [ExpensesController, FinanceController, FinanceReportsController, MoneyController],
  providers: [ExpensesService, ExpenseReceiptService, FinanceService, MoneyService],
  exports: [FinanceService],
})
export class FinanceModule {}
