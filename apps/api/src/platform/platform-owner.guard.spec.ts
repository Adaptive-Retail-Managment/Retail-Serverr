import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { PlatformOwnerGuard } from './platform-owner.guard';
import { PrismaService } from '../database/prisma.service';

function contextWith(userId?: string): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ user: userId ? { userId } : undefined }),
    }),
  } as unknown as ExecutionContext;
}

function mockPrisma(user: unknown) {
  return {
    user: { findUnique: jest.fn().mockResolvedValue(user) },
  } as unknown as PrismaService;
}

const OWNER_USER = {
  status: 'ACTIVE',
  platformRole: { code: 'PLATFORM_OWNER', businessId: null, isSystem: true },
};

describe('PlatformOwnerGuard', () => {
  it('allows a user holding the PLATFORM_OWNER system role', async () => {
    const guard = new PlatformOwnerGuard(mockPrisma(OWNER_USER));
    await expect(guard.canActivate(contextWith('u1'))).resolves.toBe(true);
  });

  it('rejects unauthenticated requests', async () => {
    const guard = new PlatformOwnerGuard(mockPrisma(null));
    await expect(guard.canActivate(contextWith())).rejects.toThrow(ForbiddenException);
  });

  it('rejects users with no platform role (OWNER/MANAGER/CASHIER business roles)', async () => {
    const guard = new PlatformOwnerGuard(mockPrisma({ status: 'ACTIVE', platformRole: null }));
    await expect(guard.canActivate(contextWith('u2'))).rejects.toThrow(ForbiddenException);
  });

  it('rejects a platformRole pointing at a business-scoped role', async () => {
    const guard = new PlatformOwnerGuard(
      mockPrisma({
        status: 'ACTIVE',
        platformRole: { code: 'PLATFORM_OWNER', businessId: 'biz-1', isSystem: false },
      }),
    );
    await expect(guard.canActivate(contextWith('u3'))).rejects.toThrow(ForbiddenException);
  });

  it('rejects non-PLATFORM_OWNER platform roles', async () => {
    const guard = new PlatformOwnerGuard(
      mockPrisma({
        status: 'ACTIVE',
        platformRole: { code: 'SUPPORT_AGENT', businessId: null, isSystem: true },
      }),
    );
    await expect(guard.canActivate(contextWith('u4'))).rejects.toThrow(ForbiddenException);
  });

  it('rejects suspended/deactivated accounts even with the role', async () => {
    const guard = new PlatformOwnerGuard(mockPrisma({ ...OWNER_USER, status: 'SUSPENDED' }));
    await expect(guard.canActivate(contextWith('u5'))).rejects.toThrow(ForbiddenException);
  });
});
