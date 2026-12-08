import { ForbiddenException } from '@nestjs/common';
import { ExecutionContext } from '@nestjs/common';
import { BusinessAccessGuard } from './business-access.guard';
import { MembershipService } from '../services/membership.service';

describe('BusinessAccessGuard', () => {
  let guard: BusinessAccessGuard;
  let membershipService: jest.Mocked<MembershipService>;

  beforeEach(() => {
    membershipService = {
      validateBusinessAccess: jest.fn(),
    } as unknown as jest.Mocked<MembershipService>;
    guard = new BusinessAccessGuard(membershipService);
  });

  it('allows access when user has valid business membership', async () => {
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          user: { userId: 'user-1' },
          params: { businessId: 'business-1' },
        }),
      }),
    } as unknown as ExecutionContext;

    membershipService.validateBusinessAccess.mockResolvedValue({
      membershipId: 'membership-1',
      roleCode: 'OWNER',
      isOwner: true,
      status: 'ACTIVE',
    });

    const result = await guard.canActivate(context);

    expect(result).toBe(true);
    expect(membershipService.validateBusinessAccess).toHaveBeenCalledWith(
      'user-1',
      'business-1',
    );
  });

  it('throws ForbiddenException when user is not authenticated', async () => {
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          user: null,
          params: { businessId: 'business-1' },
        }),
      }),
    } as unknown as ExecutionContext;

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
    } as unknown as ExecutionContext;

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });

  it('throws ForbiddenException when membership validation fails', async () => {
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          user: { userId: 'user-1' },
          params: { businessId: 'business-1' },
        }),
      }),
    } as unknown as ExecutionContext;

    membershipService.validateBusinessAccess.mockRejectedValue(
      new ForbiddenException('No access'),
    );

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });
});
