import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter';
import { AppModule } from '../../src/app.module';
import { DatabaseHealthService } from '../../src/database/database-health.service';
import { PrismaService } from '../../src/database/prisma.service';
import { JwtService } from '../../src/identity/services/jwt.service';
import { IndustrySeedService } from '../../src/business/services/industry-seed.service';

// ---------------------------------------------------------------------------
// Platform administration e2e — authorization through the real HTTP stack
// (global JwtAuthGuard + PlatformOwnerGuard + controller wiring).
// PrismaService is mocked; the guard performs its own DB role check.
// ---------------------------------------------------------------------------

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
    .useValue({
      onApplicationBootstrap: jest.fn().mockResolvedValue(undefined),
      seedSharedCategories: jest.fn().mockResolvedValue(undefined),
      backfillAll: jest.fn().mockResolvedValue({ businesses: 0 }),
    })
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

async function makeToken(userId: string): Promise<string> {
  const tmpModule = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DatabaseHealthService)
    .useValue({ check: jest.fn() })
    .overrideProvider(PrismaService)
    .useValue({
      industryCategory: { upsert: jest.fn() },
      industryProductType: { upsert: jest.fn() },
      productTemplate: { upsert: jest.fn() },
      industryBrandReference: { upsert: jest.fn() },
      business: { findMany: jest.fn().mockResolvedValue([]) },
    })
    .overrideProvider(IndustrySeedService)
    .useValue({
      onApplicationBootstrap: jest.fn().mockResolvedValue(undefined),
      seedSharedCategories: jest.fn().mockResolvedValue(undefined),
      backfillAll: jest.fn().mockResolvedValue({ businesses: 0 }),
    })
    .compile();

  const jwtSvc = tmpModule.get(JwtService);
  const token = await jwtSvc.generateAccessToken(userId);
  await tmpModule.close();
  return token;
}

const PLATFORM_OWNER_USER = {
  status: 'ACTIVE',
  platformRole: { code: 'PLATFORM_OWNER', businessId: null, isSystem: true },
};

const REGULAR_USER = {
  status: 'ACTIVE',
  platformRole: null,
};

const ownerToken = () => makeToken('platform-owner-id');
const userToken = () => makeToken('regular-user-id');

// Minimal prisma surface: guard reads user.findUnique; listPlans reads plan.findMany.
function prismaFor(userRow: object) {
  return {
    user: { findUnique: jest.fn().mockResolvedValue(userRow) },
    plan: { findMany: jest.fn().mockResolvedValue([]) },
  };
}

describe('Platform administration authorization', () => {
  let app: INestApplication;

  afterEach(async () => {
    if (app) await app.close();
  });

  it('returns 401 for unauthenticated requests', async () => {
    app = await buildApp(prismaFor(PLATFORM_OWNER_USER));

    await request(app.getHttpServer()).get('/api/v1/platform/plans').expect(401);
  });

  it('returns 403 for an authenticated user without a platform role', async () => {
    app = await buildApp(prismaFor(REGULAR_USER));

    const res = await request(app.getHttpServer())
      .get('/api/v1/platform/plans')
      .set('Authorization', `Bearer ${await userToken()}`)
      .expect(403);

    expect(res.body.status).toBe(403);
  });

  it('returns 403 when the platform-role row is business-scoped (spoof attempt)', async () => {
    const spoofed = {
      status: 'ACTIVE',
      platformRole: { code: 'PLATFORM_OWNER', businessId: 'biz-1', isSystem: true },
    };
    app = await buildApp(prismaFor(spoofed));

    await request(app.getHttpServer())
      .get('/api/v1/platform/plans')
      .set('Authorization', `Bearer ${await userToken()}`)
      .expect(403);
  });

  it('returns 403 when the role is not a system role', async () => {
    const notSystem = {
      status: 'ACTIVE',
      platformRole: { code: 'PLATFORM_OWNER', businessId: null, isSystem: false },
    };
    app = await buildApp(prismaFor(notSystem));

    await request(app.getHttpServer())
      .get('/api/v1/platform/plans')
      .set('Authorization', `Bearer ${await userToken()}`)
      .expect(403);
  });

  it('returns 403 for a suspended account even with the platform role', async () => {
    const suspended = { ...PLATFORM_OWNER_USER, status: 'SUSPENDED' };
    app = await buildApp(prismaFor(suspended));

    await request(app.getHttpServer())
      .get('/api/v1/platform/plans')
      .set('Authorization', `Bearer ${await ownerToken()}`)
      .expect(403);
  });

  it('returns 403 for every platform endpoint family to non-owners', async () => {
    app = await buildApp(prismaFor(REGULAR_USER));
    const token = await userToken();

    for (const path of [
      '/api/v1/platform/overview',
      '/api/v1/platform/businesses',
      '/api/v1/platform/subscriptions',
      '/api/v1/platform/payments',
      '/api/v1/platform/users',
      '/api/v1/platform/audit-logs',
      '/api/v1/platform/settings',
    ]) {
      await request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
    }

    await request(app.getHttpServer())
      .post('/api/v1/platform/businesses/biz-1/status')
      .set('Authorization', `Bearer ${token}`)
      .send({ action: 'SUSPEND', reason: 'test' })
      .expect(403);

    await request(app.getHttpServer())
      .patch('/api/v1/platform/users/u-1/platform-role')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleCode: 'PLATFORM_OWNER' })
      .expect(403);

    await request(app.getHttpServer())
      .patch('/api/v1/platform/settings/platform.maintenance_mode')
      .set('Authorization', `Bearer ${token}`)
      .send({ value: 'true' })
      .expect(403);
  });

  it('allows a platform owner to reach platform endpoints', async () => {
    app = await buildApp(prismaFor(PLATFORM_OWNER_USER));

    const res = await request(app.getHttpServer())
      .get('/api/v1/platform/plans')
      .set('Authorization', `Bearer ${await ownerToken()}`)
      .expect(200);

    expect(res.body).toEqual([]);
  });
});
