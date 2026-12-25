import { Module } from '@nestjs/common';
import { PlatformController } from './platform.controller';
import { PlatformAdminService } from './platform-admin.service';
import { PlatformOwnerGuard } from './platform-owner.guard';

@Module({
  controllers: [PlatformController],
  providers: [PlatformAdminService, PlatformOwnerGuard],
})
export class PlatformModule {}
