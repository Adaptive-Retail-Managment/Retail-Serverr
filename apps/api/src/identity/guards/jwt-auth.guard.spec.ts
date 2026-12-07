import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtAuthGuard, IS_PUBLIC_KEY, Public } from './jwt-auth.guard';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function buildContext(_isPublic: boolean | undefined): ExecutionContext {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({}),
  } as unknown as ExecutionContext;
}

function buildReflector(value: boolean | undefined): Reflector {
  return {
    getAllAndOverride: jest.fn().mockReturnValue(value),
  } as unknown as Reflector;
}

// ---------------------------------------------------------------------------
// IS_PUBLIC_KEY and @Public() decorator
// ---------------------------------------------------------------------------

describe('@Public() decorator', () => {
  it('IS_PUBLIC_KEY is a non-empty string', () => {
    expect(typeof IS_PUBLIC_KEY).toBe('string');
    expect(IS_PUBLIC_KEY.length).toBeGreaterThan(0);
  });

  it('Public() is a function that returns a decorator', () => {
    expect(typeof Public).toBe('function');
    expect(typeof Public()).toBe('function');
  });
});

// ---------------------------------------------------------------------------
// JwtAuthGuard.canActivate
// ---------------------------------------------------------------------------

describe('JwtAuthGuard.canActivate', () => {
  it('returns true immediately when isPublic metadata is true', () => {
    const reflector = buildReflector(true);
    const guard = new JwtAuthGuard(reflector);
    const ctx = buildContext(true);

    // The guard should short-circuit before calling Passport's canActivate.
    // We verify this by checking it returns true (a synchronous value or
    // promise resolving to true) without throwing.
    const result = guard.canActivate(ctx);
    // Could be boolean or Observable — resolve if needed
    expect(result).toBe(true);
  });

  it('calls super.canActivate when isPublic metadata is false', () => {
    const reflector = buildReflector(false);
    const guard = new JwtAuthGuard(reflector);
    const ctx = buildContext(false);

    // Spy on the parent canActivate. We just check it is called — the
    // Passport strategy itself is not under test here.
    const superSpy = jest
      .spyOn(Object.getPrototypeOf(Object.getPrototypeOf(guard)), 'canActivate')
      .mockReturnValue(true);

    guard.canActivate(ctx);

    expect(superSpy).toHaveBeenCalledWith(ctx);
    superSpy.mockRestore();
  });

  it('calls super.canActivate when isPublic metadata is undefined', () => {
    const reflector = buildReflector(undefined);
    const guard = new JwtAuthGuard(reflector);
    const ctx = buildContext(undefined);

    const superSpy = jest
      .spyOn(Object.getPrototypeOf(Object.getPrototypeOf(guard)), 'canActivate')
      .mockReturnValue(true);

    guard.canActivate(ctx);

    expect(superSpy).toHaveBeenCalled();
    superSpy.mockRestore();
  });

  it('uses the correct metadata key when checking isPublic', () => {
    const reflector = buildReflector(true);
    const guard = new JwtAuthGuard(reflector);
    const ctx = buildContext(true);

    guard.canActivate(ctx);

    expect((reflector.getAllAndOverride as jest.Mock)).toHaveBeenCalledWith(
      IS_PUBLIC_KEY,
      expect.any(Array),
    );
  });
});
