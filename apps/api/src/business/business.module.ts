import { Module } from '@nestjs/common';
import { MembershipService } from './services/membership.service';
import { BusinessController } from './business.controller';
import { BusinessAccessGuard } from './guards/business-access.guard';
import { BranchAccessGuard } from './guards/branch-access.guard';
import { PermissionGuard } from './guards/permission.guard';

@Module({
  controllers: [BusinessController],
  providers: [
    MembershipService,
    BusinessAccessGuard,
    BranchAccessGuard,
    PermissionGuard,
  ],
  exports: [
    MembershipService,
    BusinessAccessGuard,
    BranchAccessGuard,
    PermissionGuard,
  ],
})
export class BusinessModule {}
