import { Module } from '@nestjs/common';
import { DemoSeedService } from './demo-seed.service';
import { DemoResetController } from './demo-reset.controller';
import { DatabaseModule } from '../database/prisma.module';
import { BusinessModule } from '../business/business.module';

/**
 * Platform initialization module.
 *
 * Provides services and controllers for:
 * - Demo data seeding
 * - Demo data reset
 * - Platform initialization (permissions, roles, plans)
 */
@Module({
  imports: [DatabaseModule, BusinessModule],
  providers: [DemoSeedService],
  controllers: [DemoResetController],
  exports: [DemoSeedService],
})
export class PlatformInitModule {}
