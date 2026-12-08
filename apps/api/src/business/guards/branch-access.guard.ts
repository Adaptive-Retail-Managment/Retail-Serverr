import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { MembershipService } from '../services/membership.service';

interface BranchRequest {
  user: { userId: string };
  params: { businessId: string; branchId: string };
}

/**
 * Guard to validate that the authenticated user has access to the branch
 * specified in the route parameters.
 *
 * Usage:
 *   @UseGuards(BusinessAccessGuard, BranchAccessGuard)
 *   @Get('businesses/:businessId/branches/:branchId/...')
 *   async someMethod(@Param('branchId') branchId: string) { ... }
 */
@Injectable()
export class BranchAccessGuard implements CanActivate {
  constructor(private readonly membershipService: MembershipService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<BranchRequest>();
    const userId = request.user?.userId;
    const businessId = request.params?.businessId;
    const branchId = request.params?.branchId;

    if (!userId) {
      throw new ForbiddenException('User not authenticated');
    }

    if (!businessId) {
      throw new ForbiddenException('Business ID is required');
    }

    if (!branchId) {
      throw new ForbiddenException('Branch ID is required');
    }

    try {
      await this.membershipService.validateBranchAccess(userId, businessId, branchId);
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException || error instanceof Error) {
        throw error;
      }
      throw new ForbiddenException('Access denied');
    }
  }
}
