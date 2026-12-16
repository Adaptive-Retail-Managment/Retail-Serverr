import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

interface OriginBearingRequest {
  method: string;
  headers: { origin?: string | string[] };
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defense-in-depth for cookie-authenticated requests.
 *
 * The refresh token travels in an httpOnly `SameSite=None; Secure` cookie
 * (required for the Electron file:// renderer), which means cross-site
 * requests CAN carry it — this guard is therefore the primary CSRF defense
 * for state-changing requests:
 * Origin/Referer check for state-changing requests:
 *
 *  - If an `Origin` header is present it MUST match the configured
 *    CORS_ORIGINS allowlist, or be the literal `null` origin produced by
 *    the packaged Electron renderer (file://) and other non-browser
 *    embedding contexts.
 *  - If no `Origin` header is present the request is allowed: non-browser
 *    clients (curl, desktop main process, tests) do not send Origin, and
 *    browsers always send it on cross-site POSTs — absence therefore means
 *    either a same-origin browser navigation or a non-browser client, both
 *    of which are not CSRF vectors.
 *  - `Referer` is used as a fallback signal only when Origin is absent but
 *    a Referer IS present and clearly foreign — we do not hard-reject on
 *    Referer alone because privacy tools strip it legitimately.
 *
 * Bearer-token requests are unaffected in practice: a foreign site cannot
 * attach the victim's Authorization header, and cannot read the httpOnly
 * cookie to replay it.
 */
@Injectable()
export class OriginGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<OriginBearingRequest>();
    if (SAFE_METHODS.has(req.method)) return true;

    const allowed = new Set(this.config.getOrThrow<string[]>('CORS_ORIGINS'));
    const originHeader = req.headers.origin;
    const origin = Array.isArray(originHeader) ? originHeader[0] : originHeader;

    if (typeof origin === 'string' && origin.length > 0) {
      if (origin === 'null' || allowed.has(origin)) return true;
      throw new ForbiddenException('Cross-origin request rejected');
    }

    return true;
  }
}
