import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter';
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

function mockPrisma(overrides: Partial<PrismaService> = {}): jest.Mocked<PrismaService> {
  return {
    membership: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    branch: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    membershipBranchAssignment: {
      findMany: jest.fn(),
    },
    business: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
    subscription: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    industryProductType: {
      upsert: jest.fn(),
    },
    productTemplate: { upsert: jest.fn() },
    industryBrandReference: { upsert: jest.fn() },
    ...overrides,
  } as unknown as jest.Mocked<PrismaService>;
}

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
      business: {
        ...((prismaOverride as { business?: object }).business ?? {}),
        findMany: jest.fn().mockResolvedValue([]),
      },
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
// Fixtures
// ---------------------------------------------------------------------------

const ACTIVE_MEMBERSHIP = {
  id: 'membership-1',
  businessId: 'business-1',
  userId: 'user-1',
  status: 'ACTIVE',
  isOwner: true,
  joinedAt: new Date('2024-01-15'),
  business: {
    id: 'business-1',
    name: 'Test Business',
    slug: 'test-business',
    type: 'GROCERY',
    status: 'ACTIVE',
  },
  role: {
    code: 'OWNER',
    name: 'Business Owner',
  },
};

const ACTIVE_BRANCH = {
  id: 'branch-1',
  businessId: 'business-1',
  name: 'Downtown Store',
  code: 'DT01',
  isActive: true,
};

// ---------------------------------------------------------------------------
// Suite 1: GET /api/v1/businesses — list user's businesses
// ---------------------------------------------------------------------------

describe('GET /api/v1/businesses', () => {
  let app: INestApplication;
  let accessToken: string;

  beforeAll(async () => {
    const tmpModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseHealthService)
      .useValue({ check: jest.fn() })
      .overrideProvider(PrismaService)
      .useValue({
        user: { findUnique: jest.fn() },
        membership: { findUnique: jest.fn() },
        industryProductType: { upsert: jest.fn() },
      })
      .compile();

    const { JwtService } = await import('../../src/identity/services/jwt.service');
    const jwtSvc = tmpModule.get(JwtService);
    accessToken = await jwtSvc.generateAccessToken('user-1');
    await tmpModule.close();
  });

  afterEach(async () => {
    if (app) await app.close();
  });

  it('returns 200 with list of businesses for authenticated user', async () => {
    const prisma = {
      membership: {
        findMany: jest.fn().mockResolvedValue([ACTIVE_MEMBERSHIP]),
      },
      subscription: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };

    app = await buildApp(prisma);

    const res = await request(app.getHttpServer())
      .get('/api/v1/businesses')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({
      id: 'business-1',
      name: 'Test Business',
      roleCode: 'OWNER',
      isOwner: true,
    });
  });

  it('returns 401 when no Authorization header is provided', async () => {
    app = await buildApp({ membership: { findMany: jest.fn() } });

    await request(app.getHttpServer()).get('/api/v1/businesses').expect(401);
  });

  it('returns 200 with empty array when user has no memberships', async () => {
    const prisma = {
      membership: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };

    app = await buildApp(prisma);

    const res = await request(app.getHttpServer())
      .get('/api/v1/businesses')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(res.body).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Suite 2: GET /api/v1/businesses/:businessId/branches — list business branches
// ---------------------------------------------------------------------------

describe('GET /api/v1/businesses/:businessId/branches', () => {
  let app: INestApplication;
  let accessToken: string;

  beforeAll(async () => {
    const tmpModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseHealthService)
      .useValue({ check: jest.fn() })
      .overrideProvider(PrismaService)
      .useValue({
        user: { findUnique: jest.fn() },
        membership: { findUnique: jest.fn() },
        industryProductType: { upsert: jest.fn() },
      })
      .compile();

    const { JwtService } = await import('../../src/identity/services/jwt.service');
    const jwtSvc = tmpModule.get(JwtService);
    accessToken = await jwtSvc.generateAccessToken('user-1');
    await tmpModule.close();
  });

  afterEach(async () => {
    if (app) await app.close();
  });

  it('returns 200 with list of branches for authorized business', async () => {
    const prisma = {
      membership: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'membership-1',
          role: { code: 'OWNER' },
          isOwner: true,
          status: 'ACTIVE',
        }),
      },
      membershipBranchAssignment: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      branch: {
        findMany: jest.fn().mockResolvedValue([ACTIVE_BRANCH]),
      },
    };

    app = await buildApp(prisma);

    const res = await request(app.getHttpServer())
      .get('/api/v1/businesses/business-1/branches')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({
      id: 'branch-1',
      name: 'Downtown Store',
      code: 'DT01',
    });
  });

  it('returns 403 when user has no access to business', async () => {
    const prisma = {
      membership: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
    };

    app = await buildApp(prisma);

    await request(app.getHttpServer())
      .get('/api/v1/businesses/business-1/branches')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(403);
  });

  it('returns 401 when no Authorization header is provided', async () => {
    app = await buildApp({ membership: { findUnique: jest.fn() } });

    await request(app.getHttpServer()).get('/api/v1/businesses/business-1/branches').expect(401);
  });
});

// ---------------------------------------------------------------------------
// Suite 3: GET /api/v1/businesses/:businessId/context — get business context
// ---------------------------------------------------------------------------

describe('GET /api/v1/businesses/:businessId/context', () => {
  let app: INestApplication;
  let accessToken: string;

  beforeAll(async () => {
    const tmpModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseHealthService)
      .useValue({ check: jest.fn() })
      .overrideProvider(PrismaService)
      .useValue({
        user: { findUnique: jest.fn() },
        membership: { findUnique: jest.fn() },
        industryProductType: { upsert: jest.fn() },
      })
      .compile();

    const { JwtService } = await import('../../src/identity/services/jwt.service');
    const jwtSvc = tmpModule.get(JwtService);
    accessToken = await jwtSvc.generateAccessToken('user-1');
    await tmpModule.close();
  });

  afterEach(async () => {
    if (app) await app.close();
  });

  it('returns 200 with complete business context', async () => {
    const prisma = mockPrisma();
    (prisma.membership.findUnique as jest.Mock).mockResolvedValue({
      id: 'membership-1',
      role: {
        code: 'OWNER',
        rolePermissions: [{ permission: { code: 'inventory.view' } }],
      },
      isOwner: true,
      status: 'ACTIVE',
    });
    (prisma.business.findUnique as jest.Mock).mockResolvedValue({
      id: 'business-1',
      name: 'Test Business',
      slug: 'test-business',
      type: 'GROCERY',
      status: 'ACTIVE',
      defaultCurrency: 'ETB',
      timezone: 'Africa/Addis_Ababa',
    });
    (prisma.membershipBranchAssignment.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.branch.findMany as jest.Mock).mockResolvedValue([]);

    app = await buildApp(prisma);

    const res = await request(app.getHttpServer())
      .get('/api/v1/businesses/business-1/context')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(res.body).toMatchObject({
      business: {
        id: 'business-1',
        name: 'Test Business',
      },
      membership: {
        roleCode: 'OWNER',
        isOwner: true,
      },
    });
  });

  it('returns 403 when user has no access to business', async () => {
    const prisma = {
      membership: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
    };

    app = await buildApp(prisma);

    await request(app.getHttpServer())
      .get('/api/v1/businesses/business-1/context')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(403);
  });

  it('returns 404 when business does not exist', async () => {
    const prisma = {
      membership: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'membership-1',
          role: { code: 'OWNER' },
          isOwner: true,
          status: 'ACTIVE',
        }),
      },
      business: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
    };

    app = await buildApp(prisma);

    await request(app.getHttpServer())
      .get('/api/v1/businesses/business-1/context')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(404);
  });

  it('returns 401 when no Authorization header is provided', async () => {
    app = await buildApp({ membership: { findUnique: jest.fn() } });

    await request(app.getHttpServer()).get('/api/v1/businesses/business-1/context').expect(401);
  });
});
