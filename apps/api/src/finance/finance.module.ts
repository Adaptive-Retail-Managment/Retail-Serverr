import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { BusinessModule } from '../business/business.module';
import { DatabaseModule } from '../database/prisma.module';
import { EntitlementsModule } from '../entitlements/entitlements.module';
import { ExpensesController } from './controllers/expenses.controller';
import { FinanceController, FinanceReportsController } from './controllers/finance.controller';
import { ExpensesService } from './services/expenses.service';
import { FinanceService } from './services/finance.service';

@Module({
  imports: [IdentityModule, BusinessModule, DatabaseModule, EntitlementsModule],
  controllers: [ExpensesController, FinanceController, FinanceReportsController],
  providers: [ExpensesService, FinanceService],
  exports: [FinanceService],
})
export class FinanceModule {}
