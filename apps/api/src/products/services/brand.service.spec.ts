import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException, ConflictException } from '@nestjs/common';
import { BrandService } from './brand.service';
import { PrismaService } from '../../database/prisma.service';

describe('BrandService', () => {
  let service: BrandService;

  const mockPrisma = {
    brand: {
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
        BrandService,
        {
          provide: PrismaService,
          useValue: mockPrisma,
        },
      ],
    }).compile();

    service = module.get<BrandService>(BrandService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('createBrand', () => {
    it('should create a brand successfully', async () => {
      const businessId = 'business-1';
      const dto = {
        code: 'NIKE',
        name: 'Nike',
      };
      const actorUserId = 'user-1';
      const actorMembershipId = 'membership-1';

      mockPrisma.brand.findUnique.mockResolvedValue(null);
      mockPrisma.brand.create.mockResolvedValue({
        id: 'brand-1',
        businessId,
        code: dto.code,
        name: dto.name,
        archivedAt: null,
        createdAt: new Date(),
      });
      mockPrisma.auditEvent.create.mockResolvedValue({});

      const result = await service.createBrand(businessId, dto, actorUserId, actorMembershipId);

      expect(result).toBeDefined();
      expect(result.id).toBe('brand-1');
      expect(result.code).toBe(dto.code);
      expect(result.name).toBe(dto.name);
      expect(mockPrisma.brand.create).toHaveBeenCalledWith({
        data: {
          businessId,
          code: dto.code,
          name: dto.name,
        },
      });
      expect(mockPrisma.auditEvent.create).toHaveBeenCalled();
    });

    it('should throw ConflictException if code already exists', async () => {
      const businessId = 'business-1';
      const dto = {
        code: 'NIKE',
        name: 'Nike',
      };

      mockPrisma.brand.findUnique.mockResolvedValue({ id: 'existing' });

      await expect(service.createBrand(businessId, dto, 'user-1', 'membership-1')).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('getBrand', () => {
    it('should return a brand', async () => {
      const businessId = 'business-1';
      const brandId = 'brand-1';

      mockPrisma.brand.findUnique.mockResolvedValue({
        id: brandId,
        businessId,
        code: 'NIKE',
        name: 'Nike',
        archivedAt: null,
        createdAt: new Date(),
      });

      const result = await service.getBrand(businessId, brandId);

      expect(result).toBeDefined();
      expect(result.id).toBe(brandId);
    });

    it('should throw NotFoundException if brand not found', async () => {
      mockPrisma.brand.findUnique.mockResolvedValue(null);

      await expect(service.getBrand('business-1', 'nonexistent')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('listBrands', () => {
    it('should return brands', async () => {
      const businessId = 'business-1';

      mockPrisma.brand.findMany.mockResolvedValue([
        {
          id: 'brand-1',
          businessId,
          code: 'NIKE',
          name: 'Nike',
          archivedAt: null,
          createdAt: new Date(),
        },
      ]);

      const result = await service.listBrands(businessId, {});

      expect(result).toHaveLength(1);
      expect(result[0]?.name).toBe('Nike');
    });

    it('should filter out archived brands by default', async () => {
      const businessId = 'business-1';

      mockPrisma.brand.findMany.mockResolvedValue([]);

      await service.listBrands(businessId, {
        includeArchived: false,
      });

      expect(mockPrisma.brand.findMany).toHaveBeenCalledWith({
        where: { businessId, archivedAt: null },
        orderBy: { name: 'asc' },
      });
    });

    it('should include archived brands when requested', async () => {
      const businessId = 'business-1';

      mockPrisma.brand.findMany.mockResolvedValue([]);

      await service.listBrands(businessId, {
        includeArchived: true,
      });

      expect(mockPrisma.brand.findMany).toHaveBeenCalledWith({
        where: { businessId },
        orderBy: { name: 'asc' },
      });
    });

    it('should search by name or code', async () => {
      const businessId = 'business-1';

      mockPrisma.brand.findMany.mockResolvedValue([]);

      await service.listBrands(businessId, {
        search: 'Nike',
      });

      expect(mockPrisma.brand.findMany).toHaveBeenCalledWith({
        where: {
          businessId,
          archivedAt: null,
          OR: [
            { name: { contains: 'Nike', mode: 'insensitive' } },
            { code: { contains: 'Nike', mode: 'insensitive' } },
          ],
        },
        orderBy: { name: 'asc' },
      });
    });
  });

  describe('updateBrand', () => {
    it('should update a brand', async () => {
      const businessId = 'business-1';
      const brandId = 'brand-1';
      const dto = { name: 'Updated Name' };

      mockPrisma.brand.findUnique.mockResolvedValue({
        id: brandId,
        businessId,
        code: 'NIKE',
        name: 'Nike',
        archivedAt: null,
        createdAt: new Date(),
      });
      mockPrisma.brand.update.mockResolvedValue({
        id: brandId,
        businessId,
        code: 'NIKE',
        name: dto.name,
        archivedAt: null,
        createdAt: new Date(),
      });
      mockPrisma.auditEvent.create.mockResolvedValue({});

      const result = await service.updateBrand(businessId, brandId, dto, 'user-1', 'membership-1');

      expect(result.name).toBe(dto.name);
    });

    it('should throw NotFoundException if brand not found', async () => {
      mockPrisma.brand.findUnique.mockResolvedValue(null);

      await expect(
        service.updateBrand('business-1', 'nonexistent', {}, 'user-1', 'membership-1'),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ConflictException if brand is archived', async () => {
      mockPrisma.brand.findUnique.mockResolvedValue({
        id: 'brand-1',
        archivedAt: new Date(),
      });

      await expect(
        service.updateBrand('business-1', 'brand-1', {}, 'user-1', 'membership-1'),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('archiveBrand', () => {
    it('should archive a brand', async () => {
      const businessId = 'business-1';
      const brandId = 'brand-1';

      mockPrisma.brand.findUnique.mockResolvedValue({
        id: brandId,
        businessId,
        code: 'NIKE',
        name: 'Nike',
        archivedAt: null,
      });
      mockPrisma.brand.update.mockResolvedValue({
        id: brandId,
        businessId,
        code: 'NIKE',
        name: 'Nike',
        archivedAt: new Date(),
      });
      mockPrisma.auditEvent.create.mockResolvedValue({});

      const result = await service.archiveBrand(
        businessId,
        brandId,
        { archived: true },
        'user-1',
        'membership-1',
      );

      expect(result.archivedAt).toBeDefined();
    });

    it('should restore a brand', async () => {
      const businessId = 'business-1';
      const brandId = 'brand-1';

      mockPrisma.brand.findUnique.mockResolvedValue({
        id: brandId,
        businessId,
        code: 'NIKE',
        name: 'Nike',
        archivedAt: new Date(),
      });
      mockPrisma.brand.update.mockResolvedValue({
        id: brandId,
        businessId,
        code: 'NIKE',
        name: 'Nike',
        archivedAt: null,
      });
      mockPrisma.auditEvent.create.mockResolvedValue({});

      const result = await service.archiveBrand(
        businessId,
        brandId,
        { archived: false },
        'user-1',
        'membership-1',
      );

      expect(result.archivedAt).toBeNull();
    });
  });
});
