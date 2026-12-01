import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

export interface RequestContext {
  correlationId: string;
}

/**
 * Module-level singleton. The middleware stores a RequestContext for the
 * lifetime of each request; the exception filter and any future service reads
 * from it. Outside of a middleware-managed request (e.g. unit tests) the store
 * returns undefined and callers must fall back to a local UUID.
 */
const storage = new AsyncLocalStorage<RequestContext>();

/**
 * Returns the correlation ID stored for the active request, if middleware
 * opened a context. Undefined outside a request, so callers can try the
 * request object before generating a UUID.
 */
export function getStoredCorrelationId(): string | undefined {
  return storage.getStore()?.correlationId;
}

/**
 * Returns the correlation ID for the active request, or generates a fresh UUID
 * when called outside of a request context (unit tests, background jobs).
 */
export function getCorrelationId(): string {
  return getStoredCorrelationId() ?? randomUUID();
}

/**
 * Runs `fn` inside a new request context scoped to `correlationId`.
 * Used by the middleware to wrap the remaining request pipeline.
 */
export function runWithCorrelationId<T>(correlationId: string, fn: () => T): T {
  return storage.run({ correlationId }, fn);
}
