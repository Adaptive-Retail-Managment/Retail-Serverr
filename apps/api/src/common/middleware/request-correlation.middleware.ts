import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { runWithCorrelationId } from '../context/request-context';

/** Minimal surface of Express req/res/next that the middleware actually uses. */
interface CorrelationRequest {
  headers: Record<string, string | string[] | undefined>;
  correlationId?: string;
}

interface CorrelationResponse {
  setHeader(name: string, value: string): void;
}

type NextFunction = () => void;

/**
 * Accepts values matching this pattern only.
 * First character must be alphanumeric; subsequent characters may also include
 * dot, underscore, colon, or hyphen. Maximum total length is 128 characters.
 */
const VALID_REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** Name of the inbound and outbound correlation header. */
export const CORRELATION_HEADER = 'x-request-id';

/**
 * Resolves a correlation ID for every request:
 *
 * - Accepts an incoming X-Request-Id when it matches the validation pattern
 *   and is supplied as a single, non-comma-joined value.
 * - Generates a UUID v4 in all other cases (missing, invalid format, overlong,
 *   control characters, comma-joined, or multi-value).
 *
 * The resolved ID is:
 * - Stored on `req.correlationId` for downstream code that has the request object.
 * - Stored in AsyncLocalStorage via `runWithCorrelationId` so it is accessible
 *   anywhere in the request pipeline without passing the request object through.
 * - Echoed in the `X-Request-Id` response header.
 */
@Injectable()
export class RequestCorrelationMiddleware implements NestMiddleware {
  use(req: CorrelationRequest, res: CorrelationResponse, next: NextFunction): void {
    const correlationId = resolveCorrelationId(req);

    req.correlationId = correlationId;
    res.setHeader(CORRELATION_HEADER, correlationId);

    runWithCorrelationId(correlationId, () => next());
  }
}

/**
 * Pure function so it can be unit-tested without instantiating the class.
 */
export function resolveCorrelationId(req: Pick<CorrelationRequest, 'headers'>): string {
  const raw = req.headers[CORRELATION_HEADER];

  // Reject arrays (multiple header values).
  if (Array.isArray(raw)) {
    return randomUUID();
  }

  // Reject missing header.
  if (raw === undefined || raw === '') {
    return randomUUID();
  }

  // Reject comma-joined values (client sent one header line with two IDs).
  if (raw.includes(',')) {
    return randomUUID();
  }

  const trimmed = raw.trim();

  // Reject values that contain control characters (0x00–0x1f, 0x7f).
  // The regex check below would also reject them, but an explicit guard
  // makes the intent clear.
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    return randomUUID();
  }

  // Reject values that do not match the allowed pattern or exceed 128 chars.
  if (!VALID_REQUEST_ID.test(trimmed)) {
    return randomUUID();
  }

  return trimmed;
}
