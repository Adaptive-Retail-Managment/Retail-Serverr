import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { MembershipService } from '../services/membership.service';

interface BusinessRequest {
  user: { userId: string };
  params: { businessId: string };
}

/**
 * Guard to validate that the authenticated user has access to the business
 * specified in the route parameters.
 *
 * Usage:
 *   @UseGuards(BusinessAccessGuard)
 *   @Get('businesses/:businessId/...')
 *   async someMethod(@Param('businessId') businessId: string) { ... }
 */
@Injectable()
export class BusinessAccessGuard implements CanActivate {
  constructor(private readonly membershipService: MembershipService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<BusinessRequest>();
    const userId = request.user?.userId;
    const businessId = request.params?.businessId;

    if (!userId) {
      throw new ForbiddenException('User not authenticated');
    }

    if (!businessId) {
      throw new ForbiddenException('Business ID is required');
    }

    try {
      await this.membershipService.validateBusinessAccess(userId, businessId);
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException || error instanceof Error) {
        throw error;
      }
      throw new ForbiddenException('Access denied');
    }
  }
}
