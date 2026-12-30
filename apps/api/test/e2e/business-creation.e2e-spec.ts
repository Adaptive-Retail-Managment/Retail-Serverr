import type { INestApplication } from '@nestjs/common';
import { ForbiddenException, ValidationPipe } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter';
import { AppModule } from '../../src/app.module';
import { DatabaseHealthService } from '../../src/database/database-health.service';
import { PrismaService } from '../../src/database/prisma.service';
import { OnboardingService } from '../../src/business/services/onboarding.service';
import { BusinessOnboardingService } from '../../src/business/services/business-onboarding.service';
import { IndustrySeedService } from '../../src/business/services/industry-seed.service';

/**
 * Route-level contract tests for the two business-creation flows:
 *
 *  - POST /api/v1/businesses/onboarding — PUBLIC register + first business
 *    (initial registration; used by RegisterPage).
 *  - POST /api/v1/businesses          — AUTHENTICATED additional business
 *    for an existing owner (used by the onboarding page in API mode).
 *
 * Both must coexist under the global `api` prefix + `v1` controller
 * prefix; neither may shadow the other.
 */

const prismaStub = {
  user: { findUnique: jest.fn() },
  membership: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
  industryCategory: { upsert: jest.fn() },
  industryProductType: { upsert: jest.fn() },
  productTemplate: { upsert: jest.fn() },
  industryBrandReference: { upsert: jest.fn() },
  business: { findMany: jest.fn().mockResolvedValue([]) },
} as unknown as PrismaService;

async function buildApp(overrides: {
  onboarding?: Partial<OnboardingService>;
  businessOnboarding?: Partial<BusinessOnboardingService>;
}): Promise<INestApplication> {
  const builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DatabaseHealthService)
    .useValue({ check: jest.fn().mockResolvedValue({ status: 'up', latencyMs: 1 }) })
    .overrideProvider(PrismaService)
    .useValue(prismaStub)
    .overrideProvider(IndustrySeedService)
    .useValue({
      onApplicationBootstrap: jest.fn().mockResolvedValue(undefined),
      seedSharedCategories: jest.fn().mockResolvedValue(undefined),
      backfillAll: jest.fn().mockResolvedValue({ businesses: 0 }),
    });

  if (overrides.onboarding) {
    builder.overrideProvider(OnboardingService).useValue(overrides.onboarding);
  }
  if (overrides.businessOnboarding) {
    builder.overrideProvider(BusinessOnboardingService).useValue(overrides.businessOnboarding);
  }

  const moduleRef: TestingModule = await builder.compile();
  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api', { exclude: ['health', 'ready'] });
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  await app.init();
  return app;
}

async function accessToken(): Promise<string> {
  const tmp = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DatabaseHealthService)
    .useValue({ check: jest.fn() })
    .overrideProvider(PrismaService)
    .useValue({
      ...prismaStub,
      industryProductType: { upsert: jest.fn() },
    })
    .overrideProvider(IndustrySeedService)
    .useValue({
      onApplicationBootstrap: jest.fn().mockResolvedValue(undefined),
      seedSharedCategories: jest.fn().mockResolvedValue(undefined),
      backfillAll: jest.fn().mockResolvedValue({ businesses: 0 }),
    })
    .compile();
  const { JwtService } = await import('../../src/identity/services/jwt.service');
  const token = await tmp.get(JwtService).generateAccessToken('user-1');
  await tmp.close();
  return token;
}

const ONBOARDING_DTO = {
  name: 'Selam Mart',
  slug: 'selam-mart',
  type: 'GROCERY',
  ownerEmail: 'owner@example.com',
  ownerFirstName: 'Owner',
  ownerLastName: 'One',
  ownerPassword: 'SecurePass123',
  ownerPhone: '+251911234567',
  defaultBranchName: 'Head Office',
  defaultBranchCode: 'HO01',
  planCode: 'growth',
  billingCycle: 'MONTHLY',
};

const CREATE_BUSINESS_DTO = {
  name: 'Selam Fashion',
  businessType: 'FASHION',
  currency: 'ETB',
  timezone: 'Africa/Addis_Ababa',
  firstBranch: { name: 'Main', code: 'MAIN' },
};

describe('POST /api/v1/businesses/onboarding (public registration)', () => {
  let app: INestApplication;
  afterEach(async () => {
    if (app) await app.close();
  });

  it('is reachable WITHOUT a token and delegates to OnboardingService', async () => {
    const createBusinessWithOwner = jest.fn().mockResolvedValue({
      business: { id: 'biz-1', name: 'Selam Mart', slug: 'selam-mart', type: 'GROCERY' },
      branch: { id: 'br-1', name: 'Head Office', code: 'HO01' },
      membership: { id: 'mem-1', userId: 'user-1', roleCode: 'OWNER', isOwner: true },
      tokens: { accessToken: 'at', refreshToken: 'rt', expiresIn: 900 },
    });
    app = await buildApp({ onboarding: { createBusinessWithOwner } as never });

    const res = await request(app.getHttpServer())
      .post('/api/v1/businesses/onboarding')
      .send(ONBOARDING_DTO)
      .expect(201);

    expect(createBusinessWithOwner).toHaveBeenCalledTimes(1);
    // Refresh token must travel via cookie only, never the body (P0 contract).
    expect(res.body.tokens.refreshToken).toBeUndefined();
    expect(res.body.tokens.accessToken).toBe('at');
    const setCookie = res.headers['set-cookie'];
    const cookieHeader = Array.isArray(setCookie) ? setCookie.join(';') : (setCookie ?? '');
    expect(cookieHeader).toContain('arp_rt=rt');
  });

  it('rejects invalid payloads with 400 (route is registered, validation active)', async () => {
    app = await buildApp({});
    await request(app.getHttpServer())
      .post('/api/v1/businesses/onboarding')
      .send({ name: 'x' })
      .expect(400);
  });

  it('the legacy unprefixed path /v1/businesses/onboarding does NOT exist (404)', async () => {
    app = await buildApp({});
    await request(app.getHttpServer())
      .post('/v1/businesses/onboarding')
      .send(ONBOARDING_DTO)
      .expect(404);
  });
});

describe('POST /api/v1/businesses (additional business for existing owner)', () => {
  let app: INestApplication;
  afterEach(async () => {
    if (app) await app.close();
  });

  it('requires authentication — 401 without a token', async () => {
    app = await buildApp({});
    await request(app.getHttpServer())
      .post('/api/v1/businesses')
      .send(CREATE_BUSINESS_DTO)
      .expect(401);
  });

  it('creates a business for an authenticated owner and returns 201 + Location', async () => {
    const token = await accessToken();
    const createBusiness = jest.fn().mockResolvedValue({
      business: { id: 'biz-2', name: 'Selam Fashion', businessType: 'FASHION', status: 'ACTIVE' },
      membership: { id: 'mem-2', role: 'OWNER', branchAccess: 'all' },
      branch: { id: 'br-2', name: 'Main', code: 'MAIN' },
    });
    app = await buildApp({ businessOnboarding: { createBusiness } as never });

    const res = await request(app.getHttpServer())
      .post('/api/v1/businesses')
      .set('Authorization', `Bearer ${token}`)
      .send(CREATE_BUSINESS_DTO)
      .expect(201);

    expect(createBusiness).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ name: 'Selam Fashion' }),
    );
    expect(res.headers['location']).toBe('/api/v1/businesses/biz-2');
  });

  it('surfaces platform cap/disabled rejections as 403', async () => {
    const token = await accessToken();
    const createBusiness = jest
      .fn()
      .mockRejectedValue(new ForbiddenException('Business limit reached'));
    app = await buildApp({ businessOnboarding: { createBusiness } as never });

    await request(app.getHttpServer())
      .post('/api/v1/businesses')
      .set('Authorization', `Bearer ${token}`)
      .send(CREATE_BUSINESS_DTO)
      .expect(403);
  });
});
