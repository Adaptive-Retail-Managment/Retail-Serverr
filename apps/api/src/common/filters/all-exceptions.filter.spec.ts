import {
  BadRequestException,
  HttpException,
  HttpStatus,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { AllExceptionsFilter, type ProblemDetail } from './all-exceptions.filter';
import { runWithCorrelationId } from '../context/request-context';
import { CORRELATION_HEADER } from '../middleware/request-correlation.middleware';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function buildHost(json: jest.Mock, url = '/test', correlationId?: string): ArgumentsHost {
  const setHeader = jest.fn().mockReturnThis();
  const response = {
    status: jest.fn().mockReturnThis(),
    setHeader,
    json,
  };
  const request = { method: 'GET', url, correlationId };

  return {
    switchToHttp: () => ({ getResponse: () => response, getRequest: () => request }),
  } as unknown as ArgumentsHost;
}

/** Returns the first argument passed to response.json(). */
function capturedBody(json: jest.Mock): ProblemDetail {
  expect(json).toHaveBeenCalledTimes(1);
  return json.mock.calls[0][0] as ProblemDetail;
}

/** Returns the setHeader mock from the host's response. */
function capturedSetHeader(host: ArgumentsHost): jest.Mock {
  return (host.switchToHttp().getResponse() as { setHeader: jest.Mock }).setHeader;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('AllExceptionsFilter', () => {
  let filter: AllExceptionsFilter;
  let json: jest.Mock;
  let host: ArgumentsHost;

  beforeEach(() => {
    filter = new AllExceptionsFilter();
    json = jest.fn();
    host = buildHost(json);
  });

  // -------------------------------------------------------------------------
  // Known HTTP exceptions — Problem Details shape
  // -------------------------------------------------------------------------

  it('returns the correct status and RFC 9457 shape for a 404', () => {
    filter.catch(new NotFoundException('Product not found'), host);

    const body = capturedBody(json);
    expect(body.status).toBe(404);
    expect(body.title).toBe('Not Found');
    expect(body.code).toBe('NOT_FOUND');
    expect(body.detail).toBe('Product not found');
    expect(body.type).toBe('https://httpstatuses.com/404');
  });

  it('returns 401 shape for an UnauthorizedException', () => {
    filter.catch(new UnauthorizedException(), host);

    const body = capturedBody(json);
    expect(body.status).toBe(401);
    expect(body.title).toBe('Unauthorized');
    expect(body.code).toBe('UNAUTHORIZED');
  });

  it('returns a custom status for an arbitrary HttpException subclass', () => {
    filter.catch(new HttpException('Custom error', HttpStatus.CONFLICT), host);

    const body = capturedBody(json);
    expect(body.status).toBe(409);
    expect(body.code).toBe('CONFLICT');
  });

  // -------------------------------------------------------------------------
  // D-011: ReadinessReport 503 — passthrough, not Problem Details
  // -------------------------------------------------------------------------

  it('passes the ReadinessReport body through for a 503 with checks+status+service', () => {
    const report = {
      status: 'degraded',
      service: 'api',
      version: '1.0.0',
      uptimeSeconds: 42,
      timestamp: '2026-11-30T00:00:00.000Z',
      checks: { database: { status: 'down', latencyMs: 3000 } },
    };
    filter.catch(new ServiceUnavailableException(report), host);

    // response.json() receives the report object directly — not a ProblemDetail.
    expect(json).toHaveBeenCalledTimes(1);
    const body = json.mock.calls[0][0] as typeof report;
    expect(body).toMatchObject({
      status: 'degraded',
      service: 'api',
      checks: { database: { status: 'down' } },
    });
    // Must NOT be wrapped in a ProblemDetail envelope.
    expect(body).not.toHaveProperty('code');
    expect(body).not.toHaveProperty('type');
    expect(body).not.toHaveProperty('correlationId');
  });

  it('still echoes correlationId in the X-Request-Id header for the readiness passthrough', () => {
    const report = {
      status: 'degraded',
      service: 'api',
      version: '0.0.0',
      uptimeSeconds: 1,
      timestamp: new Date().toISOString(),
      checks: { database: { status: 'down', latencyMs: 1 } },
    };
    filter.catch(new ServiceUnavailableException(report), host);

    const setHeader = capturedSetHeader(host);
    expect(setHeader).toHaveBeenCalledWith(CORRELATION_HEADER, expect.any(String));
  });

  it('wraps a plain ServiceUnavailableException (no report body) in Problem Details', () => {
    // A 503 without a ReadinessReport-shaped body must still produce ProblemDetail.
    filter.catch(new ServiceUnavailableException('dependency unavailable'), host);

    const body = capturedBody(json);
    expect(body.status).toBe(503);
    expect(body.code).toBe('SERVICE_UNAVAILABLE');
    expect(body).toHaveProperty('correlationId');
  });

  // -------------------------------------------------------------------------
  // Validation errors
  // -------------------------------------------------------------------------

  it('unwraps a ValidationPipe array-message body into an errors[] array', () => {
    const exception = new BadRequestException({
      statusCode: 400,
      message: ['name must be a string', 'price must be a positive number'],
      error: 'Bad Request',
    });

    filter.catch(exception, host);

    const body = capturedBody(json);
    expect(body.status).toBe(400);
    expect(body.detail).toBe('Request validation failed.');
    expect(body.errors).toHaveLength(2);
    expect(body.errors?.[0]).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'name must be a string',
    });
    expect(body.errors?.[1]).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'price must be a positive number',
    });
  });

  it('handles a plain-string BadRequestException without an errors array', () => {
    filter.catch(new BadRequestException('Invalid request body'), host);

    const body = capturedBody(json);
    expect(body.status).toBe(400);
    expect(body.detail).toBe('Invalid request body');
    expect(body.errors).toBeUndefined();
  });

  // -------------------------------------------------------------------------
  // Unknown / unexpected exceptions
  // -------------------------------------------------------------------------

  it('returns 500 with a generic message for an unknown Error', () => {
    filter.catch(new Error('Something exploded internally'), host);

    const body = capturedBody(json);
    expect(body.status).toBe(500);
    expect(body.title).toBe('Internal Server Error');
    expect(body.code).toBe('INTERNAL_SERVER_ERROR');
    expect(body.detail).toBe('An unexpected error occurred. Please try again later.');
  });

  it('does not leak internal error messages to the client', () => {
    filter.catch(new Error('password authentication failed for user arp'), host);

    const body = capturedBody(json);
    expect(body.detail).not.toContain('password');
    expect(body.detail).not.toContain('arp');
    expect(body.detail).toBe('An unexpected error occurred. Please try again later.');
  });

  it('does not leak stack traces to the client', () => {
    const error = new Error('some internal error');
    filter.catch(error, host);

    const bodyString = JSON.stringify(capturedBody(json));
    expect(bodyString).not.toContain('at Object');
    expect(bodyString).not.toContain('.ts:');
  });

  it('handles a thrown non-Error value safely', () => {
    filter.catch('raw string thrown', host);

    const body = capturedBody(json);
    expect(body.status).toBe(500);
    expect(body.detail).toBe('An unexpected error occurred. Please try again later.');
  });

  it('handles null thrown safely', () => {
    filter.catch(null, host);

    const body = capturedBody(json);
    expect(body.status).toBe(500);
  });

  // -------------------------------------------------------------------------
  // correlationId — fallback UUID when no ALS context (unit tests)
  // -------------------------------------------------------------------------

  it('always includes a correlationId in the response', () => {
    filter.catch(new NotFoundException(), host);

    const body = capturedBody(json);
    expect(typeof body.correlationId).toBe('string');
    expect(body.correlationId.length).toBeGreaterThan(0);
  });

  it('uses the request correlation ID when no ALS context is active', () => {
    const jsonForRequest = jest.fn();
    const hostWithId = buildHost(jsonForRequest, '/test', 'req-object-id');

    filter.catch(new NotFoundException(), hostWithId);

    expect(capturedBody(jsonForRequest).correlationId).toBe('req-object-id');
  });

  it('falls back to a UUID when no ALS context is active', () => {
    // Unit tests run outside of middleware — getCorrelationId() falls back to UUID.
    filter.catch(new NotFoundException(), host);

    const body = capturedBody(json);
    expect(body.correlationId).toMatch(UUID_RE);
  });

  it('generates a unique correlationId per request when no ALS context', () => {
    const json2 = jest.fn();
    const host2 = buildHost(json2);

    filter.catch(new NotFoundException(), host);
    filter.catch(new NotFoundException(), host2);

    const id1 = capturedBody(json).correlationId;
    const id2 = capturedBody(json2).correlationId;
    expect(id1).not.toBe(id2);
  });

  // -------------------------------------------------------------------------
  // correlationId — reads from ALS context when middleware has run
  // -------------------------------------------------------------------------

  it('uses the ALS correlation ID when a context is active', () => {
    const knownId = 'known-correlation-01';

    runWithCorrelationId(knownId, () => {
      filter.catch(new NotFoundException(), host);
    });

    const body = capturedBody(json);
    expect(body.correlationId).toBe(knownId);
  });

  it('correlationId in body matches X-Request-Id response header', () => {
    const knownId = 'header-match-test';

    runWithCorrelationId(knownId, () => {
      filter.catch(new BadRequestException('bad'), host);
    });

    const body = capturedBody(json);
    const setHeader = capturedSetHeader(host);
    expect(body.correlationId).toBe(knownId);
    expect(setHeader).toHaveBeenCalledWith(CORRELATION_HEADER, knownId);
  });

  // -------------------------------------------------------------------------
  // X-Request-Id response header — set on every branch
  // -------------------------------------------------------------------------

  it('sets X-Request-Id on the response for a 404', () => {
    filter.catch(new NotFoundException(), host);

    const setHeader = capturedSetHeader(host);
    expect(setHeader).toHaveBeenCalledWith(CORRELATION_HEADER, expect.any(String));
  });

  it('sets X-Request-Id on the response for an unknown 500', () => {
    filter.catch(new Error('boom'), host);

    const setHeader = capturedSetHeader(host);
    expect(setHeader).toHaveBeenCalledWith(CORRELATION_HEADER, expect.any(String));
  });

  it('correlationId in body and X-Request-Id header are identical for a 500', () => {
    filter.catch(new Error('oops'), host);

    const body = capturedBody(json);
    const setHeader = capturedSetHeader(host);
    const headerValue = setHeader.mock.calls.find(
      (c: [string, string]) => c[0] === CORRELATION_HEADER,
    )?.[1] as string;

    expect(body.correlationId).toBe(headerValue);
  });
});
