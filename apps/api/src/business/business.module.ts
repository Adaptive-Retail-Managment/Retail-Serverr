import { Module } from '@nestjs/common';
import { MembershipService } from './services/membership.service';
import { OnboardingService } from './services/onboarding.service';
import { BusinessController } from './business.controller';
import { BusinessAccessGuard } from './guards/business-access.guard';
import { BranchAccessGuard } from './guards/branch-access.guard';
import { PermissionGuard } from './guards/permission.guard';
import { IdentityModule } from '../identity/identity.module';

@Module({
  imports: [IdentityModule],
  controllers: [BusinessController],
  providers: [
    MembershipService,
    OnboardingService,
    BusinessAccessGuard,
    BranchAccessGuard,
    PermissionGuard,
  ],
  exports: [
    MembershipService,
    OnboardingService,
    BusinessAccessGuard,
    BranchAccessGuard,
    PermissionGuard,
  ],
})
export class BusinessModule {}
