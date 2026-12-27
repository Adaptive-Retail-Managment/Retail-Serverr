import { Module } from '@nestjs/common';
import { MembershipService } from './services/membership.service';
import { OnboardingService } from './services/onboarding.service';
import { BusinessOnboardingService } from './services/business-onboarding.service';
import { IndustrySeedService } from './services/industry-seed.service';
import { MultiBusinessDiscountService } from '../payments/multi-business-discount.service';
import { BusinessController } from './business.controller';
import { MeController } from './me.controller';
import { BusinessAccessGuard } from './guards/business-access.guard';
import { BranchAccessGuard } from './guards/branch-access.guard';
import { PermissionGuard } from './guards/permission.guard';
import { IdentityModule } from '../identity/identity.module';
import { EmailModule } from '../email/email.module';

@Module({
  imports: [IdentityModule, EmailModule],
  controllers: [BusinessController, MeController],
  providers: [
    MembershipService,
    OnboardingService,
    BusinessOnboardingService,
    IndustrySeedService,
    MultiBusinessDiscountService,
    BusinessAccessGuard,
    BranchAccessGuard,
    PermissionGuard,
  ],
  exports: [
    MembershipService,
    OnboardingService,
    BusinessOnboardingService,
    IndustrySeedService,
    MultiBusinessDiscountService,
    BusinessAccessGuard,
    BranchAccessGuard,
    PermissionGuard,
  ],
})
export class BusinessModule {}
