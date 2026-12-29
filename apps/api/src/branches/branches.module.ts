import { Module } from '@nestjs/common';
import { BranchesController } from './branches.controller';
import { BranchesService } from './branches.service';
import { DatabaseModule } from '../database/prisma.module';
import { BusinessModule } from '../business/business.module';
import { EntitlementsModule } from '../entitlements/entitlements.module';

@Module({
  imports: [DatabaseModule, BusinessModule, EntitlementsModule],
  controllers: [BranchesController],
  providers: [BranchesService],
  exports: [BranchesService],
})
export class BranchesModule {}
