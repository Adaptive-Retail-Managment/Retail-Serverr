import { Controller, Get, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { CORS_ALLOWED_HEADERS, createCorsOptions } from './cors.config';

const FRONTEND_ORIGIN = 'https://modern-manage.vercel.app';
const ALLOWED = new Set([FRONTEND_ORIGIN, 'http://localhost:5173', 'http://localhost:5175']);

@Controller('ping')
class PingController {
  @Get()
  ping(): { ok: true } {
    return { ok: true };
  }
}

@Module({ controllers: [PingController] })
class CorsTestModule {}

async function buildApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [CorsTestModule] }).compile();
  const app = moduleRef.createNestApplication();
  app.enableCors(createCorsOptions(ALLOWED));
  await app.init();
  return app;
}

describe('createCorsOptions', () => {
  it('allows every header the web client sends, including X-Request-Id', () => {
    for (const header of [
      'Content-Type',
      'Authorization',
      'Accept',
      'Idempotency-Key',
      'X-Request-Id',
    ]) {
      expect(CORS_ALLOWED_HEADERS).toContain(header);
    }
  });

  it('keeps credentials enabled and never uses a wildcard origin', () => {
    const options = createCorsOptions(ALLOWED);
    expect(options.credentials).toBe(true);
    expect(options.origin).not.toBe('*');
  });
});

describe('CORS preflight (real middleware)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await buildApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('OPTIONS preflight for /api/v1/auth/login accepts X-Request-Id', async () => {
    const res = await request(app.getHttpServer())
      .options('/api/v1/auth/login')
      .set('Origin', FRONTEND_ORIGIN)
      .set('Access-Control-Request-Method', 'POST')
      .set(
        'Access-Control-Request-Headers',
        'content-type,authorization,x-request-id,idempotency-key',
      );

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(FRONTEND_ORIGIN);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    const allowed = String(res.headers['access-control-allow-headers']).toLowerCase();
    expect(allowed).toContain('x-request-id');
    expect(allowed).toContain('content-type');
    expect(allowed).toContain('authorization');
    expect(allowed).toContain('idempotency-key');
    expect(allowed).toContain('accept');
  });

  it('rejects preflight from a non-allowlisted origin', async () => {
    const res = await request(app.getHttpServer())
      .options('/api/v1/auth/login')
      .set('Origin', 'https://evil.example.com')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,x-request-id');

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('actual request echoes allow-origin and credentials for the frontend', async () => {
    const res = await request(app.getHttpServer()).get('/ping').set('Origin', FRONTEND_ORIGIN);

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe(FRONTEND_ORIGIN);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });
});
