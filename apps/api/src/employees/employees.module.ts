import { Module } from '@nestjs/common';
import { EmployeesController } from './employees.controller';
import { EmployeesService } from './employees.service';
import { BusinessModule } from '../business/business.module';
import { EmailModule } from '../email/email.module';

@Module({
  imports: [BusinessModule, EmailModule],
  controllers: [EmployeesController],
  providers: [EmployeesService],
})
export class EmployeesModule {}
