import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter';
import { CORRELATION_HEADER } from '../../src/common/middleware/request-correlation.middleware';
import { AppModule } from '../../src/app.module';
import { DatabaseHealthService } from '../../src/database/database-health.service';
import { PrismaService } from '../../src/database/prisma.service';
import { IndustrySeedService } from '../../src/business/services/industry-seed.service';

// Mock IndustrySeedService to prevent seeding during e2e tests
class MockIndustrySeedService {
  async onApplicationBootstrap(): Promise<void> {
    // No-op for tests
  }
  async seedSharedCategories(): Promise<void> {
    // No-op for tests
  }
  async backfillAll(): Promise<{ businesses: number }> {
    return { businesses: 0 };
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Build a minimal app wired with mocked DB providers. */
async function buildApp(prismaOverride: object): Promise<INestApplication> {
  const moduleRef: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DatabaseHealthService)
    .useValue({ check: jest.fn().mockResolvedValue({ status: 'up', latencyMs: 1 }) })
    .overrideProvider(PrismaService)
    .useValue({
      ...prismaOverride,
      industryCategory: { upsert: jest.fn() },
      industryProductType: { upsert: jest.fn() },
      productTemplate: { upsert: jest.fn() },
      industryBrandReference: { upsert: jest.fn() },
      business: { findMany: jest.fn().mockResolvedValue([]) },
    })
    .overrideProvider(IndustrySeedService)
    .useClass(MockIndustrySeedService)
    .compile();

  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api', { exclude: ['health', 'ready'] });
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  await app.init();
  return app;
}

// ---------------------------------------------------------------------------
// Fixtures — these match the shape PrismaService returns
// ---------------------------------------------------------------------------

const ACTIVE_USER = {
  id: 'user-uuid-1',
  email: 'alice@example.com',
  phone: '+251911234567',
  firstName: 'Alice',
  lastName: 'Smith',
  status: 'ACTIVE',
  lastLoginAt: null,
  credential: {
    passwordHash: '', // will be set per test
    algorithm: 'argon2id',
    pepperVersion: 1,
  },
};

// ---------------------------------------------------------------------------
// Suite 0: POST /api/v1/auth/register — public endpoint
// ---------------------------------------------------------------------------

describe('POST /api/v1/auth/register', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const tmpModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseHealthService)
      .useValue({ check: jest.fn() })
      .overrideProvider(PrismaService)
      .useValue({
        user: { findUnique: jest.fn(), create: jest.fn() },
      })
      .compile();

    await tmpModule.close();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('returns 201 with user data on successful registration', async () => {
    jest.setTimeout(15000);
    jest.setTimeout(10000);
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({
          id: 'new-user-id',
          email: 'new@example.com',
          phone: '+251911234567',
          firstName: 'New',
          lastName: 'User',
          status: 'ACTIVE',
        }),
      },
      $transaction: jest.fn((callback) =>
        callback({
          user: {
            create: jest.fn().mockResolvedValue({
              id: 'new-user-id',
              email: 'new@example.com',
              phone: '+251911234567',
              firstName: 'New',
              lastName: 'User',
              status: 'ACTIVE',
            }),
          },
        }),
      ),
      industryProductType: { upsert: jest.fn() },
    };

    app = await buildApp(prisma);

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: 'new@example.com',
        firstName: 'New',
        lastName: 'User',
        phone: '+251911234567',
        password: 'SecurePass123!',
      })
      .expect(201);

    expect(res.body.user).toMatchObject({
      id: 'new-user-id',
      email: 'new@example.com',
      fullName: 'New User',
      status: 'ACTIVE',
    });
    expect(res.body.user).not.toHaveProperty('password');
  });

  it('is accessible without an Authorization header (@Public)', async () => {
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({
          id: 'new-user-id',
          email: 'new@example.com',
          phone: '+251911234567',
          firstName: 'New',
          lastName: 'User',
          status: 'ACTIVE',
        }),
      },
      $transaction: jest.fn((callback) =>
        callback({
          user: {
            create: jest.fn().mockResolvedValue({
              id: 'new-user-id',
              email: 'new@example.com',
              phone: '+251911234567',
              firstName: 'New',
              lastName: 'User',
              status: 'ACTIVE',
            }),
          },
        }),
      ),
      industryProductType: { upsert: jest.fn() },
    };

    app = await buildApp(prisma);

    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: 'new@example.com',
        firstName: 'New',
        lastName: 'User',
        phone: '+251911234567',
        password: 'SecurePass123!',
      })
      .expect(201);
  });

  it('returns 409 when email already exists', async () => {
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(ACTIVE_USER),
      },
    };

    app = await buildApp(prisma);

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: 'alice@example.com',
        phone: '+251911234567',
        firstName: 'New',
        lastName: 'User',
        password: 'SecurePass123!',
      })
      .expect(409);

    expect(res.body.code).toBe('CONFLICT');
  });

  it('returns 400 when email field is missing', async () => {
    app = await buildApp({
      user: { findUnique: jest.fn() },
      industryProductType: { upsert: jest.fn() },
    });

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        firstName: 'New',
        lastName: 'User',
        phone: '+251911234567',
        password: 'SecurePass123!',
      })
      .expect(400);

    expect(res.body.code).toBe('BAD_REQUEST');
  });

  it('returns 400 when password is shorter than 8 characters', async () => {
    app = await buildApp({
      user: { findUnique: jest.fn() },
      industryProductType: { upsert: jest.fn() },
    });

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: 'new@example.com',
        firstName: 'New',
        lastName: 'User',
        phone: '+251911234567',
        password: 'short',
      })
      .expect(400);

    expect(res.body.code).toBe('BAD_REQUEST');
  });
});

// ---------------------------------------------------------------------------
// Suite 1: GET /api/v1/auth/me — authenticated endpoint
// ---------------------------------------------------------------------------

describe('GET /api/v1/auth/me', () => {
  let app: INestApplication;
  let accessToken: string;

  beforeAll(async () => {
    const tmpModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseHealthService)
      .useValue({ check: jest.fn() })
      .overrideProvider(PrismaService)
      .useValue({
        user: { findUnique: jest.fn(), update: jest.fn() },
        userSession: { create: jest.fn() },
        industryProductType: { upsert: jest.fn() },
      })
      .compile();

    const { JwtService } = await import('../../src/identity/services/jwt.service');
    const jwtSvc = tmpModule.get(JwtService);
    accessToken = await jwtSvc.generateAccessToken('user-uuid-1');
    await tmpModule.close();
  });

  afterEach(async () => {
    if (app) await app.close();
  });

  it('returns 200 with user profile when valid token is provided', async () => {
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'user-uuid-1',
          email: 'alice@example.com',
          phone: '+251911234567',
          firstName: 'Alice',
          lastName: 'Smith',
          status: 'ACTIVE',
          emailVerifiedAt: null,
          lastLoginAt: new Date(),
          createdAt: new Date(),
        }),
      },
    };

    app = await buildApp(prisma);

    const res = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(res.body).toMatchObject({
      id: 'user-uuid-1',
      email: 'alice@example.com',
      fullName: 'Alice Smith',
      status: 'ACTIVE',
    });
    expect(res.body).not.toHaveProperty('password');
  });

  it('returns 401 when no Authorization header is provided', async () => {
    app = await buildApp({ user: { findUnique: jest.fn() } });

    await request(app.getHttpServer()).get('/api/v1/auth/me').expect(401);
  });

  it('returns 401 when Authorization header contains a malformed token', async () => {
    app = await buildApp({ user: { findUnique: jest.fn() } });

    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer not.a.valid.jwt')
      .expect(401);
  });
});

// ---------------------------------------------------------------------------
// Suite 3: POST /api/v1/auth/login — public endpoint
// ---------------------------------------------------------------------------

describe('POST /api/v1/auth/login', () => {
  let app: INestApplication;

  // Build a fresh PasswordService to generate a real hash for the fixture.
  // This avoids hardcoding an argon2 hash and keeps tests independent of
  // algorithm internals.
  let realPasswordHash: string;

  beforeAll(async () => {
    // Temporarily build an app just to get PasswordService for hashing.
    const tmpModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseHealthService)
      .useValue({ check: jest.fn() })
      .overrideProvider(PrismaService)
      .useValue({
        user: { findUnique: jest.fn(), update: jest.fn() },
        userSession: { create: jest.fn() },
        industryProductType: { upsert: jest.fn() },
      })
      .compile();

    const { PasswordService } = await import('../../src/identity/services/password.service');
    const passwordSvc = tmpModule.get(PasswordService);
    realPasswordHash = await passwordSvc.hash('SecurePass123!');
    await tmpModule.close();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('returns 200 with accessToken and user; refresh token only via httpOnly cookie', async () => {
    const user = {
      ...ACTIVE_USER,
      credential: { ...ACTIVE_USER.credential, passwordHash: realPasswordHash },
    };
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(user),
        update: jest.fn().mockResolvedValue(user),
      },
      userSession: {
        create: jest.fn().mockResolvedValue({ id: 'sess-1', userId: user.id, familyId: 'fam-1' }),
      },
    };

    app = await buildApp(prisma);

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'alice@example.com', password: 'SecurePass123!' })
      .expect(200);

    expect(typeof res.body.accessToken).toBe('string');
    // Refresh token must NOT appear in the body — it travels only in the
    // httpOnly cookie.
    expect(res.body.refreshToken).toBeUndefined();
    const setCookie = res.headers['set-cookie'];
    expect(Array.isArray(setCookie) ? setCookie.join(';') : String(setCookie)).toContain('arp_rt=');
    expect(res.body.user).toMatchObject({ id: user.id, email: user.email });
    // Tokens must not be empty
    expect(res.body.accessToken.length).toBeGreaterThan(20);
  });

  it('login is accessible without an Authorization header (@Public)', async () => {
    const user = {
      ...ACTIVE_USER,
      credential: { ...ACTIVE_USER.credential, passwordHash: realPasswordHash },
    };
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(user),
        update: jest.fn().mockResolvedValue(user),
      },
      userSession: {
        create: jest.fn().mockResolvedValue({ id: 'sess-1', userId: user.id, familyId: 'fam-1' }),
      },
    };

    app = await buildApp(prisma);

    // No Authorization header — must not get 401
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'alice@example.com', password: 'SecurePass123!' })
      .expect(200);
  });

  it('returns Problem Details 401 for wrong password', async () => {
    const user = {
      ...ACTIVE_USER,
      credential: { ...ACTIVE_USER.credential, passwordHash: realPasswordHash },
    };
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      userSession: { create: jest.fn() },
    };

    app = await buildApp(prisma);

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'alice@example.com', password: 'WrongPassword!' })
      .expect(401);

    expect(res.body).toMatchObject({ status: 401, code: 'UNAUTHORIZED' });
    expect(typeof res.body.correlationId).toBe('string');
  });

  it('returns 401 for unknown email without revealing existence', async () => {
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(null) },
    };

    app = await buildApp(prisma);

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.com', password: 'AnyPassword1!' })
      .expect(401);

    expect(res.body.detail).toBe('Invalid credentials');
  });

  it('returns 400 for missing email field', async () => {
    app = await buildApp({ user: { findUnique: jest.fn() } });

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ password: 'SecurePass123!' })
      .expect(400);

    expect(res.body.code).toBe('BAD_REQUEST');
  });

  it('returns 400 for password shorter than 8 characters', async () => {
    app = await buildApp({ user: { findUnique: jest.fn() } });

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'alice@example.com', password: 'short' })
      .expect(400);

    expect(res.body.code).toBe('BAD_REQUEST');
  });

  it('echoes X-Request-Id on a successful login', async () => {
    const user = {
      ...ACTIVE_USER,
      credential: { ...ACTIVE_USER.credential, passwordHash: realPasswordHash },
    };
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(user),
        update: jest.fn().mockResolvedValue(user),
      },
      userSession: {
        create: jest.fn().mockResolvedValue({ id: 's1', userId: user.id, familyId: 'f1' }),
      },
    };

    app = await buildApp(prisma);

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(CORRELATION_HEADER, 'login-req-01')
      .send({ email: 'alice@example.com', password: 'SecurePass123!' })
      .expect(200);

    expect(res.headers[CORRELATION_HEADER]).toBe('login-req-01');
  });
});

// ---------------------------------------------------------------------------
// Suite 4: POST /api/v1/auth/refresh — public endpoint
// ---------------------------------------------------------------------------

describe('POST /api/v1/auth/refresh', () => {
  let app: INestApplication;

  afterEach(async () => {
    if (app) await app.close();
  });

  it('is accessible without an Authorization header (@Public)', async () => {
    // We just need it not to return 401 for missing bearer — the refresh
    // token itself may be invalid but the guard must not block first.
    const prisma = {
      user: { findUnique: jest.fn() },
      userSession: { findFirst: jest.fn().mockResolvedValue(null) },
    };

    app = await buildApp(prisma);

    // Invalid refresh token → 401 from AuthService, not from guard
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: 'invalid.token.here' })
      .expect(401);

    // The error must come from business logic, not from the JWT guard
    expect(res.body.code).toBe('UNAUTHORIZED');
  });

  it('returns 400 when refreshToken field is missing', async () => {
    app = await buildApp({ userSession: { findFirst: jest.fn() } });

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({})
      .expect(400);

    expect(res.body.code).toBe('BAD_REQUEST');
  });
});

// ---------------------------------------------------------------------------
// Suite 5: Global guard — protected routes require a valid token
// ---------------------------------------------------------------------------

describe('Global JWT guard', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await buildApp({
      user: { findUnique: jest.fn() },
      userSession: { findFirst: jest.fn() },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns 401 Problem Details when no Authorization header is sent to a protected route', async () => {
    // /api/v1/auth/logout requires auth — no @Public() on it
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .send({ refreshToken: 'some-token' })
      .expect(401);

    expect(res.body).toMatchObject({ status: 401, code: 'UNAUTHORIZED' });
    expect(typeof res.body.correlationId).toBe('string');
  });

  it('returns 401 when Authorization header contains a malformed token', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Authorization', 'Bearer not.a.valid.jwt')
      .send({ refreshToken: 'some-token' })
      .expect(401);

    expect(res.body.status).toBe(401);
  });

  it('returns 401 when Authorization header uses wrong scheme', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Authorization', 'Basic dXNlcjpwYXNz')
      .send({ refreshToken: 'some-token' })
      .expect(401);

    expect(res.body.status).toBe(401);
  });

  it('does not expose internal error details in 401 responses', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Authorization', 'Bearer bad.token.here')
      .send({ refreshToken: 'x' })
      .expect(401);

    const body = JSON.stringify(res.body);
    expect(body).not.toContain('stack');
    expect(body).not.toContain('sql');
    expect(body).not.toContain('password');
    expect(body).not.toContain('secret');
  });

  it('returns 401 for logout-all without a token', async () => {
    const res = await request(app.getHttpServer()).post('/api/v1/auth/logout-all').expect(401);

    expect(res.body.status).toBe(401);
  });

  it('health endpoint is still accessible without a token (@Public)', async () => {
    await request(app.getHttpServer()).get('/health').expect(200);
  });

  it('ready endpoint is still accessible without a token (@Public)', async () => {
    await request(app.getHttpServer()).get('/ready').expect(200);
  });

  it('correlationId is present in 401 error responses', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .send({ refreshToken: 'x' })
      .expect(401);

    expect(res.body.correlationId).toMatch(UUID_RE);
  });
});

// ---------------------------------------------------------------------------
// Suite 6: POST /api/v1/auth/logout — authenticated endpoint
// ---------------------------------------------------------------------------

describe('POST /api/v1/auth/logout', () => {
  let app: INestApplication;
  let accessToken: string;

  // Build a real access token using the JWT service with the test secret.
  beforeAll(async () => {
    const tmpModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseHealthService)
      .useValue({ check: jest.fn() })
      .overrideProvider(PrismaService)
      .useValue({
        user: { findUnique: jest.fn(), update: jest.fn() },
        userSession: { create: jest.fn() },
        industryProductType: { upsert: jest.fn() },
      })
      .compile();

    const { JwtService } = await import('../../src/identity/services/jwt.service');
    const jwtSvc = tmpModule.get(JwtService);
    accessToken = await jwtSvc.generateAccessToken('user-uuid-1');
    await tmpModule.close();
  });

  afterEach(async () => {
    if (app) await app.close();
  });

  it('returns 200 when a valid token and refreshToken are provided', async () => {
    const prisma = {
      userSession: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'sess-1',
          userId: 'user-uuid-1',
          familyId: 'fam-1',
          revokedAt: null,
          expiresAt: new Date(Date.now() + 3600_000),
          refreshHash: 'some-hash',
        }),
        update: jest.fn().mockResolvedValue({}),
      },
    };

    app = await buildApp(prisma);

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ refreshToken: 'some-refresh-token' })
      .expect(200);

    expect(res.body.message).toBe('Logout successful');
  });

  it('returns 401 when no Authorization header is provided', async () => {
    app = await buildApp({ userSession: { findFirst: jest.fn() } });

    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .send({ refreshToken: 'token' })
      .expect(401);
  });

  it('returns 400 when refreshToken body field is missing', async () => {
    app = await buildApp({ userSession: { findFirst: jest.fn() } });

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({})
      .expect(400);

    expect(res.body.code).toBe('BAD_REQUEST');
  });
});

// ---------------------------------------------------------------------------
// Suite 7: POST /api/v1/auth/logout-all — authenticated endpoint
// ---------------------------------------------------------------------------

describe('POST /api/v1/auth/logout-all', () => {
  let app: INestApplication;
  let accessToken: string;

  beforeAll(async () => {
    const tmpModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseHealthService)
      .useValue({ check: jest.fn() })
      .overrideProvider(PrismaService)
      .useValue({
        user: { findUnique: jest.fn(), update: jest.fn() },
        userSession: { create: jest.fn() },
        industryProductType: { upsert: jest.fn() },
      })
      .compile();

    const { JwtService } = await import('../../src/identity/services/jwt.service');
    const jwtSvc = tmpModule.get(JwtService);
    accessToken = await jwtSvc.generateAccessToken('user-uuid-1');
    await tmpModule.close();
  });

  afterEach(async () => {
    if (app) await app.close();
  });

  it('returns 200 and revokes all sessions when a valid token is provided', async () => {
    const prisma = {
      userSession: {
        updateMany: jest.fn().mockResolvedValue({ count: 3 }),
      },
    };

    app = await buildApp(prisma);

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(res.body.message).toBe('All sessions revoked');
    expect(prisma.userSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user-uuid-1' } }),
    );
  });

  it('returns 401 without a token', async () => {
    app = await buildApp({ userSession: { updateMany: jest.fn() } });

    await request(app.getHttpServer()).post('/api/v1/auth/logout-all').expect(401);
  });
});
