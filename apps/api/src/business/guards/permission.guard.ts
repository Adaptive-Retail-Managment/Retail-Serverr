import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { MembershipService } from '../services/membership.service';
import {
  REQUIRED_PERMISSIONS_KEY,
  REQUIRED_ANY_PERMISSIONS_KEY,
} from '../decorators/require-permissions.decorator';
import { hasPermission } from '../permission-policy';

interface PermissionRequest {
  user: { userId: string };
  params: { businessId: string };
}

/**
 * Guard to validate that the authenticated user has the required permissions
 * for the business specified in the route parameters.
 *
 * Must be used after BusinessAccessGuard to ensure businessId is available.
 *
 * Usage:
 *   @UseGuards(BusinessAccessGuard, PermissionGuard)
 *   @RequirePermissions('inventory.view', 'inventory.edit')
 *   @Get('businesses/:businessId/inventory')
 *   async getInventory() { ... }
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly membershipService: MembershipService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(
      REQUIRED_PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    const requiredAnyPermissions = this.reflector.getAllAndOverride<string[]>(
      REQUIRED_ANY_PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    // If no permissions are required, allow access
    if (
      (!requiredPermissions || requiredPermissions.length === 0) &&
      (!requiredAnyPermissions || requiredAnyPermissions.length === 0)
    ) {
      return true;
    }

    const request = context.switchToHttp().getRequest<PermissionRequest>();
    const userId = request.user?.userId;
    const businessId = request.params?.businessId;

    if (!userId) {
      throw new ForbiddenException('User not authenticated');
    }

    if (!businessId) {
      throw new ForbiddenException('Business ID is required');
    }

    try {
      const userPermissions = await this.membershipService.getUserPermissions(userId, businessId);

      // Check all-of and any-of permission requirements
      const hasAllPermissions =
        !requiredPermissions ||
        requiredPermissions.length === 0 ||
        requiredPermissions.every((permission) => hasPermission(userPermissions, permission));
      const hasAnyPermission =
        !requiredAnyPermissions ||
        requiredAnyPermissions.length === 0 ||
        requiredAnyPermissions.some((permission) => hasPermission(userPermissions, permission));

      if (!hasAllPermissions || !hasAnyPermission) {
        throw new ForbiddenException('Insufficient permissions');
      }

      return true;
    } catch (error) {
      if (error instanceof ForbiddenException) {
        throw error;
      }
      throw new ForbiddenException('Access denied');
    }
  }
}
