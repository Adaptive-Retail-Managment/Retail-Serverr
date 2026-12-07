import { Injectable, ExecutionContext, SetMetadata } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Reflector } from '@nestjs/core';

/** Metadata key used by @Public() and read by JwtAuthGuard. */
export const IS_PUBLIC_KEY = 'isPublic';

/**
 * Marks a route handler or controller as publicly accessible.
 * When applied, JwtAuthGuard skips token validation for that route.
 *
 * Usage:
 *   @Public()
 *   @Get('health')
 *   liveness() { ... }
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/**
 * Global JWT authentication guard.
 *
 * - Applied globally via APP_GUARD in AppModule.
 * - Skips validation for any route decorated with @Public().
 * - Rejects requests with missing, invalid, expired, or revoked tokens.
 * - Injects { userId } into request.user on success.
 */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  override canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    return super.canActivate(context);
  }
}
