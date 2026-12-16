/**
 * Refresh-token cookie transport (contract §7): web clients keep the refresh
 * token in an httpOnly cookie; the desktop main process may still pass the
 * token in the request body. Cookies are never readable by page script.
 *
 * Structural types are used instead of `express` imports so this module
 * stays framework-agnostic and does not require @types/express.
 */
export const REFRESH_COOKIE_NAME = 'arp_rt';
const REFRESH_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // matches session TTL

export interface CookieBearingResponse {
  cookie: (name: string, value: string, options: Record<string, unknown>) => unknown;
  clearCookie: (name: string, options?: Record<string, unknown>) => unknown;
}

export interface CookieBearingRequest {
  headers: { cookie?: string | string[] };
}

export function setRefreshCookie(res: CookieBearingResponse, token: string): void {
  res.cookie(REFRESH_COOKIE_NAME, token, {
    httpOnly: true,
    // SameSite=None is REQUIRED for the packaged Electron renderer: it runs
    // on a file:// (opaque) origin, so every API request is cross-site and a
    // Lax cookie would never be sent — verified live via CDP (refresh
    // returned 400 with Lax, 200 with None). The spec mandates Secure with
    // SameSite=None; Chromium treats http://localhost as a trustworthy
    // origin so local development still works. Non-localhost deployments
    // must serve the API over HTTPS.
    secure: true,
    sameSite: 'none',
    path: '/api',
    maxAge: REFRESH_COOKIE_MAX_AGE_MS,
  });
}

export function clearRefreshCookie(res: CookieBearingResponse): void {
  res.clearCookie(REFRESH_COOKIE_NAME, { path: '/api' });
}

/** Minimal cookie-header parser — avoids a cookie-parser dependency. */
export function readRefreshCookie(req: CookieBearingRequest): string | undefined {
  const header = Array.isArray(req.headers.cookie)
    ? req.headers.cookie.join(';')
    : req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === REFRESH_COOKIE_NAME) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return undefined;
}
