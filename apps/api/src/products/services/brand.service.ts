import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { AuditActorType, AuditOutcome, Prisma } from '@prisma/client';
import { CreateBrandDto, UpdateBrandDto, BrandDto, ListBrandsQueryDto } from '../dto/brand.dto';

@Injectable()
export class BrandService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Create a new brand
   */
  async createBrand(
    businessId: string,
    dto: CreateBrandDto,
    actorUserId: string,
    actorMembershipId: string,
  ): Promise<BrandDto> {
    // Check if code is unique within the business
    const existing = await this.prisma.brand.findUnique({
      where: { businessId_code: { businessId, code: dto.code } },
    });

    if (existing) {
      throw new ConflictException(`Brand with code '${dto.code}' already exists`);
    }

    // Create brand
    const brand = await this.prisma.brand.create({
      data: {
        businessId,
        code: dto.code,
        name: dto.name,
      },
    });

    // Create audit event
    await this.prisma.auditEvent.create({
      data: {
        businessId,
        actorType: AuditActorType.USER,
        actorUserId,
        actorMembershipId,
        action: 'brand.created',
        targetType: 'Brand',
        targetId: brand.id,
        outcome: AuditOutcome.SUCCESS,
        after: { brand },
        occurredAt: new Date(),
      },
    });

    return this.toDto(brand);
  }

  /**
   * Find-or-create a brand by display name. The code is derived from the
   * name so repeat calls never duplicate; existing rows are returned
   * unchanged (never overwrites a user's rename).
   */
  async upsertBrandByName(businessId: string, name: string): Promise<BrandDto> {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new BadRequestException('Brand name is required');
    }
    const code = trimmed
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40)
      .toUpperCase();
    const brand = await this.prisma.brand.upsert({
      where: { businessId_code: { businessId, code } },
      update: {},
      create: { businessId, code, name: trimmed },
    });
    return this.toDto(brand);
  }

  /**
   * Get a brand by ID
   */
  async getBrand(businessId: string, brandId: string): Promise<BrandDto> {
    const brand = await this.prisma.brand.findUnique({
      where: { businessId_id: { businessId, id: brandId } },
    });

    if (!brand) {
      throw new NotFoundException('Brand not found');
    }

    return this.toDto(brand);
  }

  /**
   * List brands for a business
   */
  async listBrands(businessId: string, query: ListBrandsQueryDto): Promise<BrandDto[]> {
    const where: Prisma.BrandWhereInput = { businessId };

    if (!query.includeArchived) {
      where.archivedAt = null;
    }

    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { code: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const brands = await this.prisma.brand.findMany({
      where,
      orderBy: { name: 'asc' },
    });

    return brands.map((brand) => this.toDto(brand));
  }

  /**
   * Update a brand
   */
  async updateBrand(
    businessId: string,
    brandId: string,
    dto: UpdateBrandDto,
    actorUserId: string,
    actorMembershipId: string,
  ): Promise<BrandDto> {
    const existing = await this.prisma.brand.findUnique({
      where: { businessId_id: { businessId, id: brandId } },
    });

    if (!existing) {
      throw new NotFoundException('Brand not found');
    }

    if (existing.archivedAt) {
      throw new ConflictException('Cannot update archived brand');
    }

    // Update brand
    const updated = await this.prisma.brand.update({
      where: { businessId_id: { businessId, id: brandId } },
      data: {
        name: dto.name,
      },
    });

    // Create audit event
    await this.prisma.auditEvent.create({
      data: {
        businessId,
        actorType: AuditActorType.USER,
        actorUserId,
        actorMembershipId,
        action: 'brand.updated',
        targetType: 'Brand',
        targetId: brandId,
        outcome: AuditOutcome.SUCCESS,
        before: { brand: existing },
        after: { brand: updated },
        occurredAt: new Date(),
      },
    });

    return this.toDto(updated);
  }

  /**
   * Archive a brand (soft delete)
   */
  async archiveBrand(
    businessId: string,
    brandId: string,
    dto: { archived: boolean },
    actorUserId: string,
    actorMembershipId: string,
  ): Promise<BrandDto> {
    const existing = await this.prisma.brand.findUnique({
      where: { businessId_id: { businessId, id: brandId } },
    });

    if (!existing) {
      throw new NotFoundException('Brand not found');
    }

    const archivedAt = dto.archived ? new Date() : null;

    // Archive or restore brand
    const updated = await this.prisma.brand.update({
      where: { businessId_id: { businessId, id: brandId } },
      data: { archivedAt },
    });

    // Create audit event
    await this.prisma.auditEvent.create({
      data: {
        businessId,
        actorType: AuditActorType.USER,
        actorUserId,
        actorMembershipId,
        action: dto.archived ? 'brand.archived' : 'brand.restored',
        targetType: 'Brand',
        targetId: brandId,
        outcome: AuditOutcome.SUCCESS,
        before: { brand: existing },
        after: { brand: updated },
        occurredAt: new Date(),
      },
    });

    return this.toDto(updated);
  }

  /**
   * Convert Prisma model to DTO
   */
  private toDto(brand: Prisma.BrandGetPayload<Record<string, never>>): BrandDto {
    return {
      id: brand.id,
      businessId: brand.businessId,
      code: brand.code,
      name: brand.name,
      archivedAt: brand.archivedAt,
      createdAt: brand.createdAt,
    };
  }
}
