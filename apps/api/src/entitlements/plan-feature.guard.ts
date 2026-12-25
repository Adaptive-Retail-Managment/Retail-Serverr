import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { EntitlementsService } from './entitlements.service';

export const PLAN_FEATURE_KEY = 'planFeature';

/**
 * Marks a controller (or handler) as requiring a plan feature key from the
 * authoritative backend PlanFeature catalog (e.g. 'purchasing',
 * 'employees', 'ai_insights'). Enforced by PlanFeatureGuard.
 */
export const RequirePlanFeature = (featureKey: string) => SetMetadata(PLAN_FEATURE_KEY, featureKey);

interface RequestWithParams {
  params?: Record<string, string | undefined>;
}

/**
 * Plan-entitlement guard. Runs AFTER JwtAuthGuard / BusinessAccessGuard /
 * PermissionGuard so authentication, tenant isolation and role
 * authorization are resolved first — plan checks never replace them.
 *
 * The business id is read from the `:businessId` route param, which every
 * business-scoped controller already carries.
 */
@Injectable()
export class PlanFeatureGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly entitlements: EntitlementsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const featureKey = this.reflector.getAllAndOverride<string>(PLAN_FEATURE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!featureKey) return true;

    const request = context.switchToHttp().getRequest<RequestWithParams>();
    const businessId = request.params?.businessId;
    if (!businessId) return true; // non-business-scoped route — nothing to check

    await this.entitlements.assertFeature(businessId, featureKey);
    return true;
  }
}
