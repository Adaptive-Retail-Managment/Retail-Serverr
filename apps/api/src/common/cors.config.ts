import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';

/**
 * Headers the web/desktop clients legitimately send. Anything not listed here
 * is rejected at preflight, so this list must stay in sync with
 * apps/web/src/lib/api-client.ts (X-Request-Id, Authorization, Content-Type,
 * Accept) and api-payments.ts (Idempotency-Key).
 *
 * An explicit allowlist is used instead of the cors package's reflect-the-
 * request default so unexpected headers cannot be smuggled through preflight.
 */
export const CORS_ALLOWED_HEADERS = [
  'Content-Type',
  'Authorization',
  'Accept',
  'Idempotency-Key',
  'X-Request-Id',
] as const;

export const CORS_ALLOWED_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;

/**
 * Builds the CORS options shared by bootstrap and tests.
 *
 * 'null' is the Origin sent by the packaged Electron renderer (file://)
 * and other non-web embedding contexts; it cannot be used by a remote
 * website to ride a victim's cookies because such requests would have
 * to originate from a null-origin context already.
 */
export function createCorsOptions(allowedOrigins: ReadonlySet<string>): CorsOptions {
  return {
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (!origin || origin === 'null' || allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
    methods: [...CORS_ALLOWED_METHODS],
    allowedHeaders: [...CORS_ALLOWED_HEADERS],
  };
}
