import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { randomUUID } from 'node:crypto';

let TEST_USER_ID: string;
let TEST_MEMBERSHIP_ID: string;
let testRoleId: string;
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../../src/database/prisma.service';
import { BrandService } from '../../src/products/services/brand.service';
import { AuditOutcome } from '@prisma/client';

describe('BrandService Integration', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let service: BrandService;
  let testBusinessId: string;
  let testBrandId: string;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [ConfigModule.forRoot()],
      providers: [PrismaService, BrandService],
    }).compile();

    app = module.createNestApplication();
    await app.init();

    prisma = module.get<PrismaService>(PrismaService);
    service = module.get<BrandService>(BrandService);

    // Create test business
    const business = await prisma.business.create({
      data: {
        id: randomUUID(),
        name: 'Test Business',
        slug: 'test-brand-business',
        type: 'GROCERY',
        status: 'ACTIVE',
      },
    });
    testBusinessId = business.id;

    // Audit events FK to Membership(businessId, id) — create a real
    // user + role + membership so actor ids satisfy the constraint.
    const role = await prisma.role.create({
      data: { id: randomUUID(), code: 'IT_OWNER_BRAND', name: 'IT Owner Brand', isSystem: true },
    });
    const user = await prisma.user.create({
      data: {
        id: randomUUID(),
        email: `it-test-brand-business@example.com`,
        firstName: 'Integration',
        lastName: 'Tester',
      },
    });
    const membership = await prisma.membership.create({
      data: {
        id: randomUUID(),
        businessId: testBusinessId,
        userId: user.id,
        roleId: role.id,
        status: 'ACTIVE',
        isOwner: true,
        joinedAt: new Date(),
      },
    });
    testRoleId = role.id;
    TEST_USER_ID = user.id;
    TEST_MEMBERSHIP_ID = membership.id;
  });

  afterAll(async () => {
    // Cleanup test data
    await prisma.auditEvent.deleteMany({ where: { businessId: testBusinessId } });
    await prisma.brand.deleteMany({ where: { businessId: testBusinessId } });
    await prisma.membership.deleteMany({ where: { businessId: testBusinessId } });
    await prisma.user.deleteMany({ where: { email: `it-test-brand-business@example.com` } });
    await prisma.role.deleteMany({ where: { id: testRoleId } });
    await prisma.business.deleteMany({ where: { id: testBusinessId } });

    await app.close();
  });

  describe('createBrand', () => {
    it('should create a brand in the database', async () => {
      const dto = {
        code: 'NIKE',
        name: 'Nike',
      };

      const result = await service.createBrand(
        testBusinessId,
        dto,
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
      );

      expect(result).toBeDefined();
      expect(result.id).toBeDefined();
      expect(result.code).toBe(dto.code);
      expect(result.name).toBe(dto.name);

      testBrandId = result.id;

      // Verify in database
      const dbBrand = await prisma.brand.findUnique({
        where: { businessId_id: { businessId: testBusinessId, id: result.id } },
      });
      expect(dbBrand).toBeDefined();
      expect(dbBrand?.code).toBe(dto.code);
      expect(dbBrand?.name).toBe(dto.name);

      // Verify audit event
      const auditEvent = await prisma.auditEvent.findFirst({
        where: {
          businessId: testBusinessId,
          targetType: 'Brand',
          targetId: result.id,
          action: 'brand.created',
        },
      });
      expect(auditEvent).toBeDefined();
      expect(auditEvent?.action).toBe('brand.created');
      expect(auditEvent?.outcome).toBe(AuditOutcome.SUCCESS);
    });

    it('should enforce unique code within business', async () => {
      const dto = {
        code: 'NIKE',
        name: 'Another Nike',
      };

      await expect(
        service.createBrand(testBusinessId, dto, TEST_USER_ID, TEST_MEMBERSHIP_ID),
      ).rejects.toThrow();
    });
  });

  describe('getBrand', () => {
    it('should retrieve a brand from the database', async () => {
      const result = await service.getBrand(testBusinessId, testBrandId);

      expect(result).toBeDefined();
      expect(result.id).toBe(testBrandId);
      expect(result.code).toBe('NIKE');
      expect(result.name).toBe('Nike');
    });

    it('should throw NotFoundException for non-existent brand', async () => {
      await expect(service.getBrand(testBusinessId, 'nonexistent')).rejects.toThrow();
    });
  });

  describe('listBrands', () => {
    it('should list all brands for the business', async () => {
      // Create another brand
      await service.createBrand(
        testBusinessId,
        { code: 'ADIDAS', name: 'Adidas' },
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
      );

      const result = await service.listBrands(testBusinessId, {});

      expect(result.length).toBeGreaterThanOrEqual(2);
      expect(result.some((b) => b.code === 'NIKE')).toBe(true);
      expect(result.some((b) => b.code === 'ADIDAS')).toBe(true);
    });

    it('should filter out archived brands by default', async () => {
      // Archive a brand
      await service.archiveBrand(
        testBusinessId,
        testBrandId,
        { archived: true },
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
      );

      const result = await service.listBrands(testBusinessId, {
        includeArchived: false,
      });

      expect(result.some((b) => b.id === testBrandId)).toBe(false);

      // Restore for other tests
      await service.archiveBrand(
        testBusinessId,
        testBrandId,
        { archived: false },
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
      );
    });

    it('should include archived brands when requested', async () => {
      const result = await service.listBrands(testBusinessId, {
        includeArchived: true,
      });

      expect(result.some((b) => b.id === testBrandId)).toBe(true);
    });

    it('should search by name or code', async () => {
      const result = await service.listBrands(testBusinessId, {
        search: 'Nike',
      });

      expect(result.some((b) => b.code === 'NIKE')).toBe(true);
    });
  });

  describe('updateBrand', () => {
    it('should update a brand in the database', async () => {
      const dto = { name: 'Updated Nike' };

      const result = await service.updateBrand(
        testBusinessId,
        testBrandId,
        dto,
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
      );

      expect(result.name).toBe(dto.name);

      // Verify in database
      const dbBrand = await prisma.brand.findUnique({
        where: { businessId_id: { businessId: testBusinessId, id: testBrandId } },
      });
      expect(dbBrand?.name).toBe(dto.name);

      // Verify audit event
      const auditEvent = await prisma.auditEvent.findFirst({
        where: {
          businessId: testBusinessId,
          targetType: 'Brand',
          targetId: testBrandId,
          action: 'brand.updated',
        },
      });
      expect(auditEvent).toBeDefined();
    });
  });

  describe('archiveBrand', () => {
    it('should soft delete a brand', async () => {
      const result = await service.archiveBrand(
        testBusinessId,
        testBrandId,
        { archived: true },
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
      );

      expect(result.archivedAt).toBeDefined();

      // Verify in database - record still exists
      const dbBrand = await prisma.brand.findUnique({
        where: { businessId_id: { businessId: testBusinessId, id: testBrandId } },
      });
      expect(dbBrand).toBeDefined();
      expect(dbBrand?.archivedAt).toBeDefined();

      // Verify audit event
      const auditEvent = await prisma.auditEvent.findFirst({
        where: {
          businessId: testBusinessId,
          targetType: 'Brand',
          targetId: testBrandId,
          action: 'brand.archived',
        },
      });
      expect(auditEvent).toBeDefined();
    });

    it('should restore an archived brand', async () => {
      const result = await service.archiveBrand(
        testBusinessId,
        testBrandId,
        { archived: false },
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
      );

      expect(result.archivedAt).toBeNull();

      const dbBrand = await prisma.brand.findUnique({
        where: { businessId_id: { businessId: testBusinessId, id: testBrandId } },
      });
      expect(dbBrand?.archivedAt).toBeNull();
    });
  });
});
