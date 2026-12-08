import { ForbiddenException, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PermissionGuard } from './permission.guard';
import { MembershipService } from '../services/membership.service';

describe('PermissionGuard', () => {
  let guard: PermissionGuard;
  let membershipService: jest.Mocked<MembershipService>;
  let reflector: jest.Mocked<Reflector>;

  beforeEach(() => {
    membershipService = {
      getUserPermissions: jest.fn(),
    } as unknown as jest.Mocked<MembershipService>;
    reflector = {
      getAllAndOverride: jest.fn(),
    } as unknown as jest.Mocked<Reflector>;
    guard = new PermissionGuard(reflector, membershipService);
  });

  it('allows access when no permissions are required', async () => {
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          user: { userId: 'user-1' },
          params: { businessId: 'business-1' },
        }),
      }),
      getHandler: () => ({}),
      getClass: () => ({}),
    } as unknown as ExecutionContext;

    reflector.getAllAndOverride.mockReturnValue(null);

    const result = await guard.canActivate(context);

    expect(result).toBe(true);
    expect(membershipService.getUserPermissions).not.toHaveBeenCalled();
  });

  it('allows access when user has all required permissions', async () => {
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          user: { userId: 'user-1' },
          params: { businessId: 'business-1' },
        }),
      }),
      getHandler: () => ({}),
      getClass: () => ({}),
    } as unknown as ExecutionContext;

    reflector.getAllAndOverride.mockReturnValue(['inventory.view', 'inventory.edit']);
    membershipService.getUserPermissions.mockResolvedValue([
      'inventory.view',
      'inventory.edit',
      'pos.access',
    ]);

    const result = await guard.canActivate(context);

    expect(result).toBe(true);
    expect(membershipService.getUserPermissions).toHaveBeenCalledWith('user-1', 'business-1');
  });

  it('throws ForbiddenException when user lacks required permissions', async () => {
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          user: { userId: 'user-1' },
          params: { businessId: 'business-1' },
        }),
      }),
      getHandler: () => ({}),
      getClass: () => ({}),
    } as unknown as ExecutionContext;

    reflector.getAllAndOverride.mockReturnValue(['inventory.view', 'inventory.delete']);
    membershipService.getUserPermissions.mockResolvedValue(['inventory.view', 'pos.access']);

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });

  it('throws ForbiddenException when user is not authenticated', async () => {
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          user: null,
          params: { businessId: 'business-1' },
        }),
      }),
      getHandler: () => ({}),
      getClass: () => ({}),
    } as unknown as ExecutionContext;

    reflector.getAllAndOverride.mockReturnValue(['inventory.view']);

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });

  it('throws ForbiddenException when businessId is missing', async () => {
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          user: { userId: 'user-1' },
          params: {},
        }),
      }),
      getHandler: () => ({}),
      getClass: () => ({}),
    } as unknown as ExecutionContext;

    reflector.getAllAndOverride.mockReturnValue(['inventory.view']);

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });

  it('throws ForbiddenException when permission check fails', async () => {
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          user: { userId: 'user-1' },
          params: { businessId: 'business-1' },
        }),
      }),
      getHandler: () => ({}),
      getClass: () => ({}),
    } as unknown as ExecutionContext;

    reflector.getAllAndOverride.mockReturnValue(['inventory.view']);
    membershipService.getUserPermissions.mockRejectedValue(
      new ForbiddenException('No access'),
    );

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });
});
