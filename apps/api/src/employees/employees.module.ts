import { Module } from '@nestjs/common';
import { EmployeesController } from './employees.controller';
import { SalaryController } from './salary.controller';
import { EmployeesService } from './employees.service';
import { SalaryService } from './salary.service';
import { BusinessModule } from '../business/business.module';
import { EmailModule } from '../email/email.module';
import { NotificationPreferencesModule } from '../notifications/notifications.module';

@Module({
  imports: [BusinessModule, EmailModule, NotificationPreferencesModule],
  controllers: [SalaryController, EmployeesController],
  providers: [EmployeesService, SalaryService],
})
export class EmployeesModule {}
