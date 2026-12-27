import { Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { AuditActorType, AuditOutcome, Prisma } from '@prisma/client';
import {
  CreateVariantDto,
  UpdateVariantDto,
  VariantDto,
  ListVariantsQueryDto,
} from '../dto/variant.dto';

@Injectable()
export class VariantService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Create a new variant for a product
   */
  async createVariant(
    businessId: string,
    productId: string,
    dto: CreateVariantDto,
    actorUserId: string,
    actorMembershipId: string,
  ): Promise<VariantDto> {
    // Verify product exists and belongs to the business
    const product = await this.prisma.product.findUnique({
      where: { businessId_id: { businessId, id: productId } },
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    if (product.archivedAt) {
      throw new ConflictException('Cannot add variant to archived product');
    }

    // Check if SKU is unique within the business
    const existing = await this.prisma.productVariant.findUnique({
      where: { businessId_sku: { businessId, sku: dto.sku } },
    });

    if (existing) {
      throw new ConflictException(`Variant with SKU '${dto.sku}' already exists`);
    }

    // Validate unit exists
    if (dto.unitId) {
      const unit = await this.prisma.unit.findUnique({
        where: { id: dto.unitId },
      });

      if (!unit) {
        throw new NotFoundException('Unit not found');
      }
    }

    // If this is the first variant or marked as default, ensure it's the only default
    if (dto.isDefault) {
      await this.prisma.productVariant.updateMany({
        where: { businessId, productId, isDefault: true },
        data: { isDefault: false },
      });
    }

    // Create variant
    const variant = await this.prisma.productVariant.create({
      data: {
        businessId,
        productId,
        sku: dto.sku,
        name: dto.name,
        unitId: dto.unitId,
        size: dto.size,
        color: dto.color,
        shade: dto.shade,
        isDefault: dto.isDefault || false,
        status: 'ACTIVE',
      },
      include: { unit: true },
    });

    // Create audit event
    await this.prisma.auditEvent.create({
      data: {
        businessId,
        actorType: AuditActorType.USER,
        actorUserId,
        actorMembershipId,
        action: 'variant.created',
        targetType: 'ProductVariant',
        targetId: variant.id,
        outcome: AuditOutcome.SUCCESS,
        after: { variant },
        occurredAt: new Date(),
      },
    });

    return this.toDto(variant);
  }

  /**
   * Get a variant by ID
   */
  async getVariant(businessId: string, variantId: string): Promise<VariantDto> {
    const variant = await this.prisma.productVariant.findUnique({
      where: { businessId_id: { businessId, id: variantId } },
      include: { unit: true },
    });

    if (!variant) {
      throw new NotFoundException('Variant not found');
    }

    return this.toDto(variant);
  }

  /**
   * List variants for a product
   */
  async listVariants(
    businessId: string,
    productId: string,
    query: ListVariantsQueryDto,
  ): Promise<VariantDto[]> {
    const where: Prisma.ProductVariantWhereInput = { businessId, productId };

    if (!query.includeArchived) {
      where.archivedAt = null;
    }

    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { sku: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const variants = await this.prisma.productVariant.findMany({
      where,
      include: { unit: true },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    });

    return variants.map((variant) => this.toDto(variant));
  }

  /**
   * Update a variant
   */
  async updateVariant(
    businessId: string,
    variantId: string,
    dto: UpdateVariantDto,
    actorUserId: string,
    actorMembershipId: string,
  ): Promise<VariantDto> {
    const existing = await this.prisma.productVariant.findUnique({
      where: { businessId_id: { businessId, id: variantId } },
    });

    if (!existing) {
      throw new NotFoundException('Variant not found');
    }

    if (existing.archivedAt) {
      throw new ConflictException('Cannot update archived variant');
    }

    // Validate unit if provided
    if (dto.unitId !== undefined) {
      if (dto.unitId === null) {
        // Clearing unit
      } else {
        const unit = await this.prisma.unit.findUnique({
          where: { id: dto.unitId },
        });

        if (!unit) {
          throw new NotFoundException('Unit not found');
        }
      }
    }

    // If setting as default, clear other defaults
    if (dto.isDefault === true && !existing.isDefault) {
      await this.prisma.productVariant.updateMany({
        where: { businessId, productId: existing.productId, isDefault: true },
        data: { isDefault: false },
      });
    }

    // Update variant
    const updated = await this.prisma.productVariant.update({
      where: { businessId_id: { businessId, id: variantId } },
      data: {
        name: dto.name,
        unitId: dto.unitId,
        size: dto.size,
        color: dto.color,
        shade: dto.shade,
        isDefault: dto.isDefault,
      },
      include: { unit: true },
    });

    // Create audit event
    await this.prisma.auditEvent.create({
      data: {
        businessId,
        actorType: AuditActorType.USER,
        actorUserId,
        actorMembershipId,
        action: 'variant.updated',
        targetType: 'ProductVariant',
        targetId: variantId,
        outcome: AuditOutcome.SUCCESS,
        before: { variant: existing },
        after: { variant: updated },
        occurredAt: new Date(),
      },
    });

    return this.toDto(updated);
  }

  /**
   * Archive a variant (soft delete)
   */
  async archiveVariant(
    businessId: string,
    variantId: string,
    dto: { archived: boolean },
    actorUserId: string,
    actorMembershipId: string,
  ): Promise<VariantDto> {
    const existing = await this.prisma.productVariant.findUnique({
      where: { businessId_id: { businessId, id: variantId } },
    });

    if (!existing) {
      throw new NotFoundException('Variant not found');
    }

    const archivedAt = dto.archived ? new Date() : null;
    const status = dto.archived ? 'ARCHIVED' : existing.status;

    // Archive or restore variant
    const updated = await this.prisma.productVariant.update({
      where: { businessId_id: { businessId, id: variantId } },
      data: { archivedAt, status },
      include: { unit: true },
    });

    // Create audit event
    await this.prisma.auditEvent.create({
      data: {
        businessId,
        actorType: AuditActorType.USER,
        actorUserId,
        actorMembershipId,
        action: dto.archived ? 'variant.archived' : 'variant.restored',
        targetType: 'ProductVariant',
        targetId: variantId,
        outcome: AuditOutcome.SUCCESS,
        before: { variant: existing },
        after: { variant: updated },
        occurredAt: new Date(),
      },
    });

    return this.toDto(updated);
  }

  /**
   * Convert Prisma model to DTO
   */
  private toDto(variant: Prisma.ProductVariantGetPayload<{ include: { unit: true } }>): VariantDto {
    return {
      id: variant.id,
      sku: variant.sku,
      name: variant.name,
      status: variant.status,
      unit: variant.unit?.code,
      attributes: undefined,
      costPrice: undefined,
      sellingPrice: undefined,
      stockByBranch: [],
    };
  }
}
