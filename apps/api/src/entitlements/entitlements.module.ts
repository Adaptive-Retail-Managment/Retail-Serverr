import { Global, Module } from '@nestjs/common';
import { EntitlementsService } from './entitlements.service';
import { PlanFeatureGuard } from './plan-feature.guard';

/**
 * Global plan-entitlement enforcement. Registered once in AppModule;
 * EntitlementsService is injectable anywhere (e.g. OnboardingService branch
 * quotas) and PlanFeatureGuard is applied per-controller via
 * @RequirePlanFeature.
 */
@Global()
@Module({
  providers: [EntitlementsService, PlanFeatureGuard],
  exports: [EntitlementsService, PlanFeatureGuard],
})
export class EntitlementsModule {}
