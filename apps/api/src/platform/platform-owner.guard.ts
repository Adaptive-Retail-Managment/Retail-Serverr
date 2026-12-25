import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';

interface PlatformRequest {
  user?: { userId?: string };
}

/**
 * Platform-level authorization guard.
 *
 * Requires the authenticated user to hold the PLATFORM_OWNER system role via
 * `User.platformRoleId`. The role row must be a platform-scoped system role
 * (`businessId IS NULL`, `isSystem = true`) — a membership role, invitation
 * role, or business-scoped role can never satisfy this check because the
 * lookup only follows the dedicated platform-role relation.
 *
 * This guard does NOT grant business access: platform owners still need an
 * explicit Membership to call tenant-scoped endpoints.
 */
@Injectable()
export class PlatformOwnerGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<PlatformRequest>();
    const userId = request.user?.userId;

    if (!userId) {
      throw new ForbiddenException('User not authenticated');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        status: true,
        platformRole: {
          select: { code: true, businessId: true, isSystem: true },
        },
      },
    });

    if (!user || user.status !== 'ACTIVE') {
      throw new ForbiddenException('Account is not active');
    }

    const role = user.platformRole;
    if (!role || role.code !== 'PLATFORM_OWNER' || role.businessId !== null || !role.isSystem) {
      throw new ForbiddenException('Platform administrator access required');
    }

    return true;
  }
}
