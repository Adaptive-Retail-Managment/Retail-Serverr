import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { randomUUID } from 'node:crypto';

let TEST_USER_ID: string;
let TEST_MEMBERSHIP_ID: string;
let testRoleId: string;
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
      imports: [ConfigModule.forRoot()],
      providers: [PrismaService, CategoryService],
    }).compile();

    app = module.createNestApplication();
    await app.init();

    prisma = module.get<PrismaService>(PrismaService);
    service = module.get<CategoryService>(CategoryService);

    // Create test business
    const business = await prisma.business.create({
      data: {
        id: randomUUID(),
        name: 'Test Business',
        slug: 'test-business',
        type: 'GROCERY',
        status: 'ACTIVE',
      },
    });
    testBusinessId = business.id;

    // Audit events FK to Membership(businessId, id) — create a real
    // user + role + membership so actor ids satisfy the constraint.
    const role = await prisma.role.create({
      data: {
        id: randomUUID(),
        code: 'IT_OWNER_CATEGORY',
        name: 'IT Owner Category',
        isSystem: true,
      },
    });
    const user = await prisma.user.create({
      data: {
        id: randomUUID(),
        email: `it-test-business@example.com`,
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
    await prisma.category.deleteMany({ where: { businessId: testBusinessId } });
    await prisma.membership.deleteMany({ where: { businessId: testBusinessId } });
    await prisma.user.deleteMany({ where: { email: `it-test-business@example.com` } });
    await prisma.role.deleteMany({ where: { id: testRoleId } });
    await prisma.business.deleteMany({ where: { id: testBusinessId } });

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
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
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
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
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
        service.createCategory(testBusinessId, dto, TEST_USER_ID, TEST_MEMBERSHIP_ID),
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
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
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
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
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
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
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
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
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
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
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
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
      );

      expect(result.archivedAt).toBeNull();

      const dbCategory = await prisma.category.findUnique({
        where: { businessId_id: { businessId: testBusinessId, id: testCategoryId } },
      });
      expect(dbCategory?.archivedAt).toBeNull();
    });
  });

  describe('category hierarchy paths', () => {
    it('builds correct paths for root, child and grandchild categories', async () => {
      const root = await service.createCategory(
        testBusinessId,
        { slug: 'hier-root', name: 'Hier Root', sortOrder: 90 },
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
      );
      expect(root.path).toBe('Hier Root');

      const child = await service.createCategory(
        testBusinessId,
        { slug: 'hier-child', name: 'Hier Child', parentId: root.id, sortOrder: 1 },
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
      );
      expect(child.path).toBe('Hier Root > Hier Child');

      const grandchild = await service.createCategory(
        testBusinessId,
        { slug: 'hier-grand', name: 'Hier Grand', parentId: child.id, sortOrder: 1 },
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
      );
      // Regression: remote implementation produced 'Hier Root > Hier Child >
      // Hier Child > Hier Grand' by appending the parent name twice.
      expect(grandchild.path).toBe('Hier Root > Hier Child > Hier Grand');
    });

    it('uses parent name when parent.path is null', async () => {
      const orphan = await service.createCategory(
        testBusinessId,
        { slug: 'null-path-parent', name: 'NullPath Parent', sortOrder: 91 },
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
      );
      // Simulate a legacy row whose materialized path was never written.
      await prisma.category.update({
        where: { businessId_id: { businessId: testBusinessId, id: orphan.id } },
        data: { path: null },
      });

      const child = await service.createCategory(
        testBusinessId,
        { slug: 'null-path-child', name: 'NullPath Child', parentId: orphan.id, sortOrder: 1 },
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
      );
      expect(child.path).toBe('NullPath Parent > NullPath Child');
    });

    it('rejects a parent category belonging to another business', async () => {
      const otherBusiness = await prisma.business.create({
        data: {
          id: randomUUID(),
          name: 'Other Business',
          slug: `other-biz-${randomUUID().slice(0, 8)}`,
          type: 'GROCERY',
          status: 'ACTIVE',
        },
      });
      // Audit events FK to Membership(businessId, id) — the foreign business
      // needs its own membership row for actor ids to satisfy the constraint.
      const foreignRole = await prisma.role.findFirstOrThrow({
        where: { code: 'IT_OWNER_CATEGORY', businessId: null },
      });
      const foreignMembership = await prisma.membership.create({
        data: {
          id: randomUUID(),
          businessId: otherBusiness.id,
          userId: TEST_USER_ID,
          roleId: foreignRole.id,
          status: 'ACTIVE',
          isOwner: true,
          joinedAt: new Date(),
        },
      });
      try {
        const foreign = await service.createCategory(
          otherBusiness.id,
          { slug: 'foreign-root', name: 'Foreign Root', sortOrder: 1 },
          TEST_USER_ID,
          foreignMembership.id,
        );

        await expect(
          service.createCategory(
            testBusinessId,
            { slug: 'cross-biz-child', name: 'CrossBiz Child', parentId: foreign.id },
            TEST_USER_ID,
            TEST_MEMBERSHIP_ID,
          ),
        ).rejects.toThrow();
      } finally {
        await prisma.auditEvent.deleteMany({ where: { businessId: otherBusiness.id } });
        await prisma.category.deleteMany({ where: { businessId: otherBusiness.id } });
        await prisma.membership.deleteMany({ where: { businessId: otherBusiness.id } });
        await prisma.business.deleteMany({ where: { id: otherBusiness.id } });
      }
    });

    it('rejects creating a child under an archived parent', async () => {
      const parent = await service.createCategory(
        testBusinessId,
        { slug: 'arch-parent', name: 'Arch Parent', sortOrder: 92 },
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
      );
      await service.archiveCategory(
        testBusinessId,
        parent.id,
        { archived: true },
        TEST_USER_ID,
        TEST_MEMBERSHIP_ID,
      );

      await expect(
        service.createCategory(
          testBusinessId,
          { slug: 'arch-child', name: 'Arch Child', parentId: parent.id },
          TEST_USER_ID,
          TEST_MEMBERSHIP_ID,
        ),
      ).rejects.toThrow();
    });
  });
});
