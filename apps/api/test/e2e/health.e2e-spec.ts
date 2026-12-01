import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter';
import { CORRELATION_HEADER } from '../../src/common/middleware/request-correlation.middleware';
import { AppModule } from '../../src/app.module';
import { DatabaseHealthService } from '../../src/database/database-health.service';

/** UUID v4 pattern */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('Health endpoints (e2e)', () => {
  let app: INestApplication;
  const databaseHealth = { check: jest.fn() };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseHealthService)
      .useValue(databaseHealth)
      .compile();

    app = moduleRef.createNestApplication();
    // AppModule.configure() registers RequestCorrelationMiddleware for all routes
    // automatically when the module is initialised via app.init().
    app.setGlobalPrefix('api', { exclude: ['health', 'ready'] });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  // -------------------------------------------------------------------------
  // GET /health — liveness
  // -------------------------------------------------------------------------

  it('GET /health returns liveness without touching the database', async () => {
    databaseHealth.check.mockReset();

    const response = await request(app.getHttpServer()).get('/health').expect(200);

    expect(response.body).toMatchObject({ status: 'ok', service: 'api' });
    expect(typeof response.body.uptimeSeconds).toBe('number');
    expect(databaseHealth.check).not.toHaveBeenCalled();
  });

  it('GET /health echoes a valid X-Request-Id in the response header', async () => {
    const response = await request(app.getHttpServer())
      .get('/health')
      .set(CORRELATION_HEADER, 'health-req-01')
      .expect(200);

    expect(response.headers[CORRELATION_HEADER]).toBe('health-req-01');
  });

  it('GET /health generates a UUID when no X-Request-Id is sent', async () => {
    const response = await request(app.getHttpServer()).get('/health').expect(200);

    expect(response.headers[CORRELATION_HEADER]).toMatch(UUID_RE);
  });

  // -------------------------------------------------------------------------
  // GET /ready — readiness (D-011: preserves ReadinessReport body)
  // -------------------------------------------------------------------------

  it('GET /ready returns 200 with ReadinessReport when the database is up', async () => {
    databaseHealth.check.mockResolvedValue({ status: 'up', latencyMs: 2 });

    const response = await request(app.getHttpServer()).get('/ready').expect(200);

    expect(response.body).toMatchObject({
      status: 'ok',
      service: 'api',
      checks: { database: { status: 'up', latencyMs: 2 } },
    });
  });

  it('GET /ready 200 echoes the incoming X-Request-Id', async () => {
    databaseHealth.check.mockResolvedValue({ status: 'up', latencyMs: 1 });

    const response = await request(app.getHttpServer())
      .get('/ready')
      .set(CORRELATION_HEADER, 'ready-up-01')
      .expect(200);

    expect(response.headers[CORRELATION_HEADER]).toBe('ready-up-01');
  });

  it('GET /ready returns 503 with the D-011 ReadinessReport body when the database is down', async () => {
    databaseHealth.check.mockResolvedValue({ status: 'down', latencyMs: 3000 });

    const response = await request(app.getHttpServer()).get('/ready').expect(503);

    // D-011: the body must be the ReadinessReport — not a Problem Details envelope.
    expect(response.body).toMatchObject({
      status: 'degraded',
      service: 'api',
      checks: { database: { status: 'down', latencyMs: 3000 } },
    });
    expect(typeof response.body.uptimeSeconds).toBe('number');
    expect(typeof response.body.timestamp).toBe('string');
    // Must NOT be a ProblemDetail wrapper.
    expect(response.body).not.toHaveProperty('code');
    expect(response.body).not.toHaveProperty('type');
    expect(response.body).not.toHaveProperty('correlationId');
  });

  it('GET /ready 503 echoes a valid X-Request-Id in the response header', async () => {
    databaseHealth.check.mockResolvedValue({ status: 'down', latencyMs: 1 });

    const response = await request(app.getHttpServer())
      .get('/ready')
      .set(CORRELATION_HEADER, 'ready-down-01')
      .expect(503);

    expect(response.headers[CORRELATION_HEADER]).toBe('ready-down-01');
  });

  it('GET /ready 503 generates a UUID when no X-Request-Id is sent', async () => {
    databaseHealth.check.mockResolvedValue({ status: 'down', latencyMs: 1 });

    const response = await request(app.getHttpServer()).get('/ready').expect(503);

    expect(response.headers[CORRELATION_HEADER]).toMatch(UUID_RE);
  });

  // -------------------------------------------------------------------------
  // Routing — prefix guard
  // -------------------------------------------------------------------------

  it('keeps probe endpoints outside the /api prefix', async () => {
    await request(app.getHttpServer()).get('/api/health').expect(404);
  });

  // -------------------------------------------------------------------------
  // Ordinary API error — Problem Details (D-024)
  // -------------------------------------------------------------------------

  it('an unknown /api route returns a Problem Details 404 with correlationId', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/does-not-exist')
      .set(CORRELATION_HEADER, 'pd-404-test')
      .expect(404);

    expect(response.body).toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
      title: 'Not Found',
    });
    expect(typeof response.body.correlationId).toBe('string');
    expect(response.body.correlationId).toBe('pd-404-test');
  });

  it('correlationId in Problem Details body matches the X-Request-Id response header', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/no-such-route')
      .set(CORRELATION_HEADER, 'match-check-01')
      .expect(404);

    expect(response.body.correlationId).toBe(response.headers[CORRELATION_HEADER]);
    expect(response.body.correlationId).toBe('match-check-01');
  });

  // -------------------------------------------------------------------------
  // X-Request-Id validation through the full stack
  // -------------------------------------------------------------------------

  it('accepts a UUID as the incoming X-Request-Id and echoes it', async () => {
    const uuid = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';

    const response = await request(app.getHttpServer())
      .get('/health')
      .set(CORRELATION_HEADER, uuid)
      .expect(200);

    expect(response.headers[CORRELATION_HEADER]).toBe(uuid);
  });

  it('replaces an invalid X-Request-Id with a generated UUID', async () => {
    const response = await request(app.getHttpServer())
      .get('/health')
      .set(CORRELATION_HEADER, '!!invalid!!')
      .expect(200);

    // The echoed ID must NOT be the invalid value sent.
    expect(response.headers[CORRELATION_HEADER]).not.toBe('!!invalid!!');
    expect(response.headers[CORRELATION_HEADER]).toMatch(UUID_RE);
  });

  it('replaces an overlong X-Request-Id with a generated UUID', async () => {
    const overlong = 'a'.repeat(129);

    const response = await request(app.getHttpServer())
      .get('/health')
      .set(CORRELATION_HEADER, overlong)
      .expect(200);

    expect(response.headers[CORRELATION_HEADER]).not.toBe(overlong);
    expect(response.headers[CORRELATION_HEADER]).toMatch(UUID_RE);
  });
});
