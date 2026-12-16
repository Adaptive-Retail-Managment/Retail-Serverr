import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../../src/database/prisma.service';
import { CategoryService } from '../../src/products/services/category.service';
import { AuditOutcome } from '@prisma/client';

describe('CategoryService Integration', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let service: CategoryService;
  let testBusinessId: string;
  let testCategoryId: string;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [PrismaService, CategoryService],
    }).compile();

    app = module.createNestApplication();
    await app.init();

    prisma = module.get<PrismaService>(PrismaService);
    service = module.get<CategoryService>(CategoryService);

    // Create test business
    const business = await prisma.business.create({
      data: {
        name: 'Test Business',
        slug: 'test-business',
        type: 'GROCERY',
        status: 'ACTIVE',
      },
    });
    testBusinessId = business.id;
  });

  afterAll(async () => {
    // Cleanup test data
    await prisma.auditEvent.deleteMany({ where: { businessId: testBusinessId } });
    await prisma.category.deleteMany({ where: { businessId: testBusinessId } });
    await prisma.business.delete({ where: { id: testBusinessId } });

    await app.close();
  });

  describe('createCategory', () => {
    it('should create a category in the database', async () => {
      const dto = {
        slug: 'electronics',
        name: 'Electronics',
        sortOrder: 1,
      };

      const result = await service.createCategory(
        testBusinessId,
        dto,
        'test-user-id',
        'test-membership-id',
      );

      expect(result).toBeDefined();
      expect(result.id).toBeDefined();
      expect(result.name).toBe(dto.name);
      expect(result.slug).toBe(dto.slug);
      expect(result.path).toBe(dto.name);

      testCategoryId = result.id;

      // Verify in database
      const dbCategory = await prisma.category.findUnique({
        where: { businessId_id: { businessId: testBusinessId, id: result.id } },
      });
      expect(dbCategory).toBeDefined();
      expect(dbCategory?.name).toBe(dto.name);

      // Verify audit event
      const auditEvent = await prisma.auditEvent.findFirst({
        where: {
          businessId: testBusinessId,
          targetType: 'Category',
          targetId: result.id,
          action: 'category.created',
        },
      });
      expect(auditEvent).toBeDefined();
      expect(auditEvent?.action).toBe('category.created');
      expect(auditEvent?.outcome).toBe(AuditOutcome.SUCCESS);
    });

    it('should create a child category with correct path', async () => {
      const dto = {
        slug: 'phones',
        name: 'Phones',
        parentId: testCategoryId,
        sortOrder: 1,
      };

      const result = await service.createCategory(
        testBusinessId,
        dto,
        'test-user-id',
        'test-membership-id',
      );

      expect(result.path).toBe('Electronics > Phones');
      expect(result.parentId).toBe(testCategoryId);
    });

    it('should enforce unique slug within business', async () => {
      const dto = {
        slug: 'electronics',
        name: 'Another Electronics',
      };

      await expect(
        service.createCategory(testBusinessId, dto, 'test-user-id', 'test-membership-id'),
      ).rejects.toThrow();
    });
  });

  describe('getCategory', () => {
    it('should retrieve a category from the database', async () => {
      const result = await service.getCategory(testBusinessId, testCategoryId);

      expect(result).toBeDefined();
      expect(result.id).toBe(testCategoryId);
      expect(result.name).toBe('Electronics');
    });

    it('should include children when requested', async () => {
      const result = await service.getCategory(testBusinessId, testCategoryId, true);

      expect(result.children).toBeDefined();
      expect(result.children?.length).toBe(1);
      expect(result.children?.[0]?.name).toBe('Phones');
    });
  });

  describe('listCategories', () => {
    it('should list all categories for the business', async () => {
      const result = await service.listCategories(testBusinessId, {});

      expect(result).toHaveLength(2);
      expect(result.some((c) => c.name === 'Electronics')).toBe(true);
      expect(result.some((c) => c.name === 'Phones')).toBe(true);
    });

    it('should filter by parent ID', async () => {
      const result = await service.listCategories(testBusinessId, {
        parentId: testCategoryId,
      });

      expect(result).toHaveLength(1);
      expect(result[0]?.name).toBe('Phones');
    });

    it('should exclude archived categories by default', async () => {
      // Archive a category
      await service.archiveCategory(
        testBusinessId,
        testCategoryId,
        { archived: true },
        'test-user-id',
        'test-membership-id',
      );

      const result = await service.listCategories(testBusinessId, {
        includeArchived: false,
      });

      expect(result).toHaveLength(1); // Only Phones remains

      // Restore for other tests
      await service.archiveCategory(
        testBusinessId,
        testCategoryId,
        { archived: false },
        'test-user-id',
        'test-membership-id',
      );
    });
  });

  describe('updateCategory', () => {
    it('should update a category in the database', async () => {
      const dto = { name: 'Updated Electronics' };

      const result = await service.updateCategory(
        testBusinessId,
        testCategoryId,
        dto,
        'test-user-id',
        'test-membership-id',
      );

      expect(result.name).toBe(dto.name);

      // Verify in database
      const dbCategory = await prisma.category.findUnique({
        where: { businessId_id: { businessId: testBusinessId, id: testCategoryId } },
      });
      expect(dbCategory?.name).toBe(dto.name);

      // Verify audit event
      const auditEvent = await prisma.auditEvent.findFirst({
        where: {
          businessId: testBusinessId,
          targetType: 'Category',
          targetId: testCategoryId,
          action: 'category.updated',
        },
      });
      expect(auditEvent).toBeDefined();
    });

    it('should update child paths when parent name changes', async () => {
      const dto = { name: 'Updated Electronics' };

      await service.updateCategory(
        testBusinessId,
        testCategoryId,
        dto,
        'test-user-id',
        'test-membership-id',
      );

      // Get child category
      const children = await prisma.category.findMany({
        where: { parentId: testCategoryId },
      });

      expect(children[0]?.path).toBe('Updated Electronics > Phones');
    });
  });

  describe('archiveCategory', () => {
    it('should soft delete a category', async () => {
      const result = await service.archiveCategory(
        testBusinessId,
        testCategoryId,
        { archived: true },
        'test-user-id',
        'test-membership-id',
      );

      expect(result.archivedAt).toBeDefined();

      // Verify in database - record still exists
      const dbCategory = await prisma.category.findUnique({
        where: { businessId_id: { businessId: testBusinessId, id: testCategoryId } },
      });
      expect(dbCategory).toBeDefined();
      expect(dbCategory?.archivedAt).toBeDefined();

      // Verify audit event
      const auditEvent = await prisma.auditEvent.findFirst({
        where: {
          businessId: testBusinessId,
          targetType: 'Category',
          targetId: testCategoryId,
          action: 'category.archived',
        },
      });
      expect(auditEvent).toBeDefined();
    });

    it('should restore an archived category', async () => {
      const result = await service.archiveCategory(
        testBusinessId,
        testCategoryId,
        { archived: false },
        'test-user-id',
        'test-membership-id',
      );

      expect(result.archivedAt).toBeNull();

      const dbCategory = await prisma.category.findUnique({
        where: { businessId_id: { businessId: testBusinessId, id: testCategoryId } },
      });
      expect(dbCategory?.archivedAt).toBeNull();
    });
  });
});
