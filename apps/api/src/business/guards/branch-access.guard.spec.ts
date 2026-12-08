import { ForbiddenException } from '@nestjs/common';
import { ExecutionContext } from '@nestjs/common';
import { BranchAccessGuard } from './branch-access.guard';
import { MembershipService } from '../services/membership.service';

describe('BranchAccessGuard', () => {
  let guard: BranchAccessGuard;
  let membershipService: jest.Mocked<MembershipService>;

  beforeEach(() => {
    membershipService = {
      validateBranchAccess: jest.fn(),
    } as unknown as jest.Mocked<MembershipService>;
    guard = new BranchAccessGuard(membershipService);
  });

  it('allows access when user has valid branch access', async () => {
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          user: { userId: 'user-1' },
          params: { businessId: 'business-1', branchId: 'branch-1' },
        }),
      }),
    } as unknown as ExecutionContext;

    membershipService.validateBranchAccess.mockResolvedValue(undefined);

    const result = await guard.canActivate(context);

    expect(result).toBe(true);
    expect(membershipService.validateBranchAccess).toHaveBeenCalledWith(
      'user-1',
      'business-1',
      'branch-1',
    );
  });

  it('throws ForbiddenException when user is not authenticated', async () => {
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          user: null,
          params: { businessId: 'business-1', branchId: 'branch-1' },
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
          params: { branchId: 'branch-1' },
        }),
      }),
    } as unknown as ExecutionContext;

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });

  it('throws ForbiddenException when branchId is missing', async () => {
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          user: { userId: 'user-1' },
          params: { businessId: 'business-1' },
        }),
      }),
    } as unknown as ExecutionContext;

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });

  it('throws ForbiddenException when branch validation fails', async () => {
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          user: { userId: 'user-1' },
          params: { businessId: 'business-1', branchId: 'branch-1' },
        }),
      }),
    } as unknown as ExecutionContext;

    membershipService.validateBranchAccess.mockRejectedValue(
      new ForbiddenException('No access'),
    );

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });
});
