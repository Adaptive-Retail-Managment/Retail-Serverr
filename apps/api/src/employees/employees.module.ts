import { Module } from '@nestjs/common';
import { EmployeesController } from './employees.controller';
import { SalaryController } from './salary.controller';
import { EmployeesService } from './employees.service';
import { SalaryService } from './salary.service';
import { BusinessModule } from '../business/business.module';
import { EmailModule } from '../email/email.module';

@Module({
  imports: [BusinessModule, EmailModule],
  // SalaryController first: its literal 'salary-records' routes must win
  // over EmployeesController's ':employeeId' parameter route.
  controllers: [SalaryController, EmployeesController],
  providers: [EmployeesService, SalaryService],
})
export class EmployeesModule {}
