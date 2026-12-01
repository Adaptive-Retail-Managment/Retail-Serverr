import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { getStoredCorrelationId } from '../context/request-context';
import { CORRELATION_HEADER } from '../middleware/request-correlation.middleware';

/**
 * RFC 9457-style problem detail returned to the client on every error.
 *
 * Fields match the contract defined in docs/api/API_ARCHITECTURE.md §6.
 * `correlationId` is populated from AsyncLocalStorage when the request has
 * passed through RequestCorrelationMiddleware, and falls back to a fresh UUID
 * otherwise (unit tests, background jobs).
 */
export interface ProblemDetail {
  type: string;
  title: string;
  status: number;
  detail: string;
  code: string;
  correlationId: string;
  errors?: Array<{ field?: string; code: string; message: string }>;
}

/**
 * Shape NestJS ValidationPipe writes into HttpException responses when it
 * collects multiple field errors. The `message` field is an array of strings
 * in that case; for other HttpExceptions it is a plain string.
 */
interface NestValidationBody {
  message: string | string[];
  error?: string;
  statusCode?: number;
}

/** Minimal surface of Express req/res that the filter actually uses. */
interface HttpRequest {
  method: string;
  url: string;
  correlationId?: string;
}

interface HttpResponse {
  status(code: number): this;
  setHeader(name: string, value: string): this;
  json(body: unknown): void;
}

function isNestValidationBody(value: unknown): value is NestValidationBody {
  return (
    typeof value === 'object' &&
    value !== null &&
    'message' in value &&
    (typeof (value as NestValidationBody).message === 'string' ||
      Array.isArray((value as NestValidationBody).message))
  );
}

/**
 * Returns true when the exception response object looks like a ReadinessReport
 * (D-011). The readiness endpoint is the only place that throws a
 * ServiceUnavailableException whose body is an object with a `checks` key.
 * We detect by shape rather than by URL so the behaviour is robust to future
 * route changes.
 */
function isReadinessReport(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const report = value as Record<string, unknown>;
  const checks = report.checks;
  if (typeof checks !== 'object' || checks === null) {
    return false;
  }

  const database = (checks as Record<string, unknown>).database;
  if (typeof database !== 'object' || database === null) {
    return false;
  }

  const probe = database as Record<string, unknown>;
  return (
    (report.status === 'ok' || report.status === 'degraded') &&
    typeof report.service === 'string' &&
    typeof report.version === 'string' &&
    typeof report.uptimeSeconds === 'number' &&
    typeof report.timestamp === 'string' &&
    (probe.status === 'up' || probe.status === 'down') &&
    typeof probe.latencyMs === 'number'
  );
}

function resolveCorrelationId(request: HttpRequest): string {
  const stored = getStoredCorrelationId();
  if (stored) {
    return stored;
  }

  if (typeof request.correlationId === 'string' && request.correlationId.length > 0) {
    return request.correlationId;
  }

  return randomUUID();
}

/**
 * Global exception filter. Catches every thrown exception and returns either:
 *
 * - The original ReadinessReport body for GET /ready 503 responses (D-011).
 * - A consistent RFC 9457 Problem Details response for all other errors (D-024).
 *
 * Internal details (stack traces, SQL, Prisma internals, file paths) never
 * reach the client. The correlation ID is read from AsyncLocalStorage so it
 * matches the X-Request-Id header the middleware already echoed.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<HttpResponse>();
    const request = ctx.getRequest<HttpRequest>();

    // Async context first, then the ID the middleware stored on the request,
    // then a fresh UUID for unit tests that call the filter directly.
    const correlationId = resolveCorrelationId(request);

    if (exception instanceof HttpException) {
      this.handleHttpException(exception, request, response, correlationId);
    } else {
      this.handleUnknownException(exception, request, response, correlationId);
    }
  }

  private handleHttpException(
    exception: HttpException,
    request: HttpRequest,
    response: HttpResponse,
    correlationId: string,
  ): void {
    const status = exception.getStatus();
    const exceptionResponse = exception.getResponse();

    // -----------------------------------------------------------------------
    // D-011: preserve the ReadinessReport body for GET /ready 503 responses.
    // The report is passed through unchanged; the correlation ID is still
    // echoed in the response header for observability.
    // -----------------------------------------------------------------------
    if (status === HttpStatus.SERVICE_UNAVAILABLE && isReadinessReport(exceptionResponse)) {
      this.logger.warn(
        `HTTP 503 ${request.method} ${request.url} — readiness degraded [${correlationId}]`,
      );
      response.status(status).setHeader(CORRELATION_HEADER, correlationId).json(exceptionResponse);
      return;
    }

    // -----------------------------------------------------------------------
    // D-024: all other HTTP exceptions → RFC 9457 Problem Details.
    // -----------------------------------------------------------------------
    let detail: string;
    let errors: ProblemDetail['errors'] | undefined;

    if (isNestValidationBody(exceptionResponse)) {
      const messages = exceptionResponse.message;
      if (Array.isArray(messages)) {
        // ValidationPipe produces an array of field-level messages.
        detail = 'Request validation failed.';
        errors = messages.map((message) => ({
          code: 'VALIDATION_ERROR',
          message,
        }));
      } else {
        detail = messages;
      }
    } else if (typeof exceptionResponse === 'string') {
      detail = exceptionResponse;
    } else {
      // Structured exception bodies other than ReadinessReport — use the
      // exception message as a safe summary.
      detail = exception.message;
    }

    const body: ProblemDetail = {
      type: `https://httpstatuses.com/${status}`,
      title: this.titleForStatus(status),
      status,
      detail,
      code: this.codeForStatus(status),
      correlationId,
      ...(errors ? { errors } : {}),
    };

    this.logger.warn(
      `HTTP ${status} ${request.method} ${request.url} — ${detail} [${correlationId}]`,
    );

    response.status(status).setHeader(CORRELATION_HEADER, correlationId).json(body);
  }

  private handleUnknownException(
    exception: unknown,
    request: HttpRequest,
    response: HttpResponse,
    correlationId: string,
  ): void {
    const status = HttpStatus.INTERNAL_SERVER_ERROR;

    // Log the full error server-side — never forward it to the client.
    this.logger.error(
      `Unhandled exception on ${request.method} ${request.url} [${correlationId}]`,
      exception instanceof Error ? exception.stack : String(exception),
    );

    const body: ProblemDetail = {
      type: `https://httpstatuses.com/${status}`,
      title: 'Internal Server Error',
      status,
      detail: 'An unexpected error occurred. Please try again later.',
      code: 'INTERNAL_SERVER_ERROR',
      correlationId,
    };

    response.status(status).setHeader(CORRELATION_HEADER, correlationId).json(body);
  }

  private titleForStatus(status: number): string {
    const titles: Record<number, string> = {
      400: 'Bad Request',
      401: 'Unauthorized',
      403: 'Forbidden',
      404: 'Not Found',
      409: 'Conflict',
      422: 'Unprocessable Entity',
      429: 'Too Many Requests',
      500: 'Internal Server Error',
      503: 'Service Unavailable',
    };
    return titles[status] ?? 'Error';
  }

  private codeForStatus(status: number): string {
    const codes: Record<number, string> = {
      400: 'BAD_REQUEST',
      401: 'UNAUTHORIZED',
      403: 'FORBIDDEN',
      404: 'NOT_FOUND',
      409: 'CONFLICT',
      422: 'UNPROCESSABLE_ENTITY',
      429: 'TOO_MANY_REQUESTS',
      500: 'INTERNAL_SERVER_ERROR',
      503: 'SERVICE_UNAVAILABLE',
    };
    return codes[status] ?? 'ERROR';
  }
}
