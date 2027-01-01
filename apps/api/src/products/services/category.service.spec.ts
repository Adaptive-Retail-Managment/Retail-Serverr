import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException, ConflictException } from '@nestjs/common';
import { CategoryService } from './category.service';
import { PrismaService } from '../../database/prisma.service';

describe('CategoryService', () => {
  let service: CategoryService;

  const mockPrisma = {
    category: {
      findUnique: jest.fn() as jest.Mock,
      findMany: jest.fn() as jest.Mock,
      create: jest.fn() as jest.Mock,
      update: jest.fn() as jest.Mock,
    },
    auditEvent: {
      create: jest.fn() as jest.Mock,
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CategoryService,
        {
          provide: PrismaService,
          useValue: mockPrisma,
        },
      ],
    }).compile();

    service = module.get<CategoryService>(CategoryService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('createCategory', () => {
    it('should create a category successfully', async () => {
      const businessId = 'business-1';
      const dto = {
        slug: 'electronics',
        name: 'Electronics',
        sortOrder: 1,
      };
      const actorUserId = 'user-1';
      const actorMembershipId = 'membership-1';

      mockPrisma.category.findUnique.mockResolvedValue(null);
      mockPrisma.category.create.mockResolvedValue({
        id: 'category-1',
        businessId,
        slug: dto.slug,
        name: dto.name,
        path: dto.name,
        sortOrder: dto.sortOrder,
        parentId: null,
        archivedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      mockPrisma.auditEvent.create.mockResolvedValue({});

      const result = await service.createCategory(businessId, dto, actorUserId, actorMembershipId);

      expect(result).toBeDefined();
      expect(result.id).toBe('category-1');
      expect(result.name).toBe(dto.name);
      expect(result.slug).toBe(dto.slug);
      expect(mockPrisma.category.create).toHaveBeenCalledWith({
        data: {
          businessId,
          slug: dto.slug,
          name: dto.name,
          path: dto.name,
          sortOrder: dto.sortOrder,
          parentId: undefined,
        },
      });
      expect(mockPrisma.auditEvent.create).toHaveBeenCalled();
    });

    it('should create a category with parent', async () => {
      const businessId = 'business-1';
      const dto = {
        slug: 'phones',
        name: 'Phones',
        parentId: 'parent-1',
        sortOrder: 1,
      };
      const actorUserId = 'user-1';
      const actorMembershipId = 'membership-1';

      mockPrisma.category.findUnique
        .mockResolvedValueOnce(null) // slug check
        .mockResolvedValueOnce({
          id: 'parent-1',
          name: 'Electronics',
          path: 'Electronics',
          archivedAt: null,
        }); // parent check
      mockPrisma.category.create.mockResolvedValue({
        id: 'category-1',
        businessId,
        slug: dto.slug,
        name: dto.name,
        path: 'Electronics > Phones',
        sortOrder: dto.sortOrder,
        parentId: dto.parentId,
        archivedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      mockPrisma.auditEvent.create.mockResolvedValue({});

      const result = await service.createCategory(businessId, dto, actorUserId, actorMembershipId);

      expect(result.path).toBe('Electronics > Phones');
    });

    it('should throw ConflictException if slug already exists', async () => {
      const businessId = 'business-1';
      const dto = {
        slug: 'electronics',
        name: 'Electronics',
      };

      mockPrisma.category.findUnique.mockResolvedValue({ id: 'existing' });

      await expect(
        service.createCategory(businessId, dto, 'user-1', 'membership-1'),
      ).rejects.toThrow(ConflictException);
    });

    it('should throw NotFoundException if parent category not found', async () => {
      const businessId = 'business-1';
      const dto = {
        slug: 'phones',
        name: 'Phones',
        parentId: 'nonexistent',
      };

      mockPrisma.category.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(null);

      await expect(
        service.createCategory(businessId, dto, 'user-1', 'membership-1'),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ConflictException if parent is archived', async () => {
      const businessId = 'business-1';
      const dto = {
        slug: 'phones',
        name: 'Phones',
        parentId: 'parent-1',
      };

      mockPrisma.category.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'parent-1', archivedAt: new Date() });

      await expect(
        service.createCategory(businessId, dto, 'user-1', 'membership-1'),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('getCategory', () => {
    it('should return a category', async () => {
      const businessId = 'business-1';
      const categoryId = 'category-1';

      mockPrisma.category.findUnique.mockResolvedValue({
        id: categoryId,
        businessId,
        name: 'Electronics',
        slug: 'electronics',
        path: 'Electronics',
        sortOrder: 1,
        parentId: null,
        archivedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.getCategory(businessId, categoryId);

      expect(result).toBeDefined();
      expect(result.id).toBe(categoryId);
    });

    it('should throw NotFoundException if category not found', async () => {
      mockPrisma.category.findUnique.mockResolvedValue(null);

      await expect(service.getCategory('business-1', 'nonexistent')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('listCategories', () => {
    it('should return categories', async () => {
      const businessId = 'business-1';

      mockPrisma.category.findMany.mockResolvedValue([
        {
          id: 'category-1',
          businessId,
          name: 'Electronics',
          slug: 'electronics',
          path: 'Electronics',
          sortOrder: 1,
          parentId: null,
          archivedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ]);

      const result = await service.listCategories(businessId, {});

      expect(result).toHaveLength(1);
      expect(result[0]?.name).toBe('Electronics');
    });

    it('should filter out archived categories by default', async () => {
      const businessId = 'business-1';

      mockPrisma.category.findMany.mockResolvedValue([]);

      await service.listCategories(businessId, {
        includeArchived: false,
      });

      expect(mockPrisma.category.findMany).toHaveBeenCalledWith({
        where: { businessId, archivedAt: null },
        include: undefined,
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });
    });

    it('should include archived categories when requested', async () => {
      const businessId = 'business-1';

      mockPrisma.category.findMany.mockResolvedValue([]);

      await service.listCategories(businessId, {
        includeArchived: true,
      });

      expect(mockPrisma.category.findMany).toHaveBeenCalledWith({
        where: { businessId },
        include: undefined,
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });
    });
  });

  describe('updateCategory', () => {
    it('should update a category', async () => {
      const businessId = 'business-1';
      const categoryId = 'category-1';
      const dto = { name: 'Updated Name' };

      mockPrisma.category.findUnique.mockResolvedValue({
        id: categoryId,
        businessId,
        name: 'Electronics',
        slug: 'electronics',
        path: 'Electronics',
        sortOrder: 1,
        parentId: null,
        archivedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      mockPrisma.category.update.mockResolvedValue({
        id: categoryId,
        businessId,
        name: dto.name,
        slug: 'electronics',
        path: dto.name,
        sortOrder: 1,
        parentId: null,
        archivedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      mockPrisma.auditEvent.create.mockResolvedValue({});

      const result = await service.updateCategory(
        businessId,
        categoryId,
        dto,
        'user-1',
        'membership-1',
      );

      expect(result.name).toBe(dto.name);
    });

    it('should throw NotFoundException if category not found', async () => {
      mockPrisma.category.findUnique.mockResolvedValue(null);

      await expect(
        service.updateCategory('business-1', 'nonexistent', {}, 'user-1', 'membership-1'),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ConflictException if category is archived', async () => {
      mockPrisma.category.findUnique.mockResolvedValue({
        id: 'category-1',
        archivedAt: new Date(),
      });

      await expect(
        service.updateCategory('business-1', 'category-1', {}, 'user-1', 'membership-1'),
      ).rejects.toThrow(ConflictException);
    });

    it('should clear parentId when dto.parentId is null', async () => {
      const businessId = 'business-1';
      const categoryId = 'category-1';

      mockPrisma.category.findUnique.mockResolvedValue({
        id: categoryId,
        businessId,
        name: 'Phones',
        slug: 'phones',
        path: 'Electronics > Phones',
        sortOrder: 1,
        parentId: 'parent-1',
        archivedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      mockPrisma.category.findMany.mockResolvedValue([]);
      mockPrisma.category.update.mockResolvedValue({
        id: categoryId,
        businessId,
        name: 'Phones',
        slug: 'phones',
        path: 'Phones',
        sortOrder: 1,
        parentId: null,
        archivedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      mockPrisma.auditEvent.create.mockResolvedValue({});

      await service.updateCategory(
        businessId,
        categoryId,
        { parentId: null },
        'user-1',
        'membership-1',
      );

      expect(mockPrisma.category.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ parentId: null, path: 'Phones' }),
        }),
      );
    });

    it('should leave parentId unchanged when it is omitted', async () => {
      const businessId = 'business-1';
      const categoryId = 'category-1';

      mockPrisma.category.findUnique.mockResolvedValue({
        id: categoryId,
        businessId,
        name: 'Phones',
        slug: 'phones',
        path: 'Electronics > Phones',
        sortOrder: 1,
        parentId: 'parent-1',
        archivedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      mockPrisma.category.findMany.mockResolvedValue([]);
      mockPrisma.category.update.mockResolvedValue({
        id: categoryId,
        businessId,
        name: 'Phones',
        slug: 'phones',
        path: 'Electronics > Phones',
        sortOrder: 2,
        parentId: 'parent-1',
        archivedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      mockPrisma.auditEvent.create.mockResolvedValue({});

      await service.updateCategory(
        businessId,
        categoryId,
        { sortOrder: 2 },
        'user-1',
        'membership-1',
      );

      const updateData = mockPrisma.category.update.mock.calls[0]![0].data;
      expect(updateData.parentId).toBeUndefined();
    });
  });

  describe('archiveCategory', () => {
    it('should archive a category', async () => {
      const businessId = 'business-1';
      const categoryId = 'category-1';

      mockPrisma.category.findUnique.mockResolvedValue({
        id: categoryId,
        businessId,
        name: 'Electronics',
        archivedAt: null,
      });
      mockPrisma.category.update.mockResolvedValue({
        id: categoryId,
        businessId,
        name: 'Electronics',
        archivedAt: new Date(),
      });
      mockPrisma.auditEvent.create.mockResolvedValue({});

      const result = await service.archiveCategory(
        businessId,
        categoryId,
        { archived: true },
        'user-1',
        'membership-1',
      );

      expect(result.archivedAt).toBeDefined();
    });

    it('should restore a category', async () => {
      const businessId = 'business-1';
      const categoryId = 'category-1';

      mockPrisma.category.findUnique.mockResolvedValue({
        id: categoryId,
        businessId,
        name: 'Electronics',
        archivedAt: new Date(),
      });
      mockPrisma.category.update.mockResolvedValue({
        id: categoryId,
        businessId,
        name: 'Electronics',
        archivedAt: null,
      });
      mockPrisma.auditEvent.create.mockResolvedValue({});

      const result = await service.archiveCategory(
        businessId,
        categoryId,
        { archived: false },
        'user-1',
        'membership-1',
      );

      expect(result.archivedAt).toBeNull();
    });
  });
});
