import { Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { AuditActorType, AuditOutcome, Prisma } from '@prisma/client';
import {
  CreateCategoryDto,
  UpdateCategoryDto,
  CategoryDto,
  ListCategoriesQueryDto,
  CategoryStatus,
} from '../dto/category.dto';

@Injectable()
export class CategoryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Create a new category
   */
  async createCategory(
    businessId: string,
    dto: CreateCategoryDto,
    actorUserId: string,
    actorMembershipId: string,
  ): Promise<CategoryDto> {
    // Check if slug is unique within the business
    const existing = await this.prisma.category.findUnique({
      where: { businessId_slug: { businessId, slug: dto.slug } },
    });

    if (existing) {
      throw new ConflictException(`Category with slug '${dto.slug}' already exists`);
    }

    // Validate parent category exists and belongs to the same business
    let parentPath = '';
    if (dto.parentId) {
      const parent = await this.prisma.category.findUnique({
        where: { businessId_id: { businessId, id: dto.parentId } },
      });

      if (!parent) {
        throw new NotFoundException('Parent category not found');
      }

      if (parent.archivedAt) {
        throw new ConflictException('Cannot add child to archived parent category');
      }

      parentPath = parent.path || parent.name;
    }

    // Calculate path
    const path = parentPath ? `${parentPath} > ${dto.name}` : dto.name;

    // Create category
    const category = await this.prisma.category.create({
      data: {
        businessId,
        parentId: dto.parentId,
        slug: dto.slug,
        name: dto.name,
        path,
        sortOrder: dto.sortOrder ?? 0,
      },
    });

    // Create audit event
    await this.prisma.auditEvent.create({
      data: {
        businessId,
        actorType: AuditActorType.USER,
        actorUserId,
        actorMembershipId,
        action: 'category.created',
        targetType: 'Category',
        targetId: category.id,
        outcome: AuditOutcome.SUCCESS,
        after: { category },
        occurredAt: new Date(),
      },
    });

    return this.toDto(category);
  }

  /**
   * Get a category by ID
   */
  async getCategory(
    businessId: string,
    categoryId: string,
    includeChildren = false,
  ): Promise<CategoryDto> {
    const category = await this.prisma.category.findUnique({
      where: { businessId_id: { businessId, id: categoryId } },
      include: includeChildren
        ? {
            children: {
              where: { archivedAt: null },
              orderBy: { sortOrder: 'asc' },
            },
          }
        : undefined,
    });

    if (!category) {
      throw new NotFoundException('Category not found');
    }

    const children = includeChildren
      ? (category as Prisma.CategoryGetPayload<{ include: { children: true } }>).children
      : undefined;

    return this.toDto(category, children);
  }

  /**
   * List categories for a business
   */
  async listCategories(businessId: string, query: ListCategoriesQueryDto): Promise<CategoryDto[]> {
    const where: Prisma.CategoryWhereInput = { businessId };

    if (!query.includeArchived) {
      where.archivedAt = null;
    }

    if (query.parentId !== undefined) {
      if (query.parentId === null) {
        where.parentId = null;
      } else {
        where.parentId = query.parentId;
      }
    }

    const categories = await this.prisma.category.findMany({
      where,
      include: query.includeChildren
        ? {
            children: {
              where: query.includeArchived ? {} : { archivedAt: null },
              orderBy: { sortOrder: 'asc' },
            },
          }
        : undefined,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });

    return categories.map((cat) => {
      const children = query.includeChildren
        ? (cat as Prisma.CategoryGetPayload<{ include: { children: true } }>).children
        : undefined;
      return this.toDto(cat, children);
    });
  }

  /**
   * Update a category
   */
  async updateCategory(
    businessId: string,
    categoryId: string,
    dto: UpdateCategoryDto,
    actorUserId: string,
    actorMembershipId: string,
  ): Promise<CategoryDto> {
    const existing = await this.prisma.category.findUnique({
      where: { businessId_id: { businessId, id: categoryId } },
    });

    if (!existing) {
      throw new NotFoundException('Category not found');
    }

    if (existing.archivedAt) {
      throw new ConflictException('Cannot update archived category');
    }

    // Validate parent category if provided
    let path = existing.path;
    if (dto.parentId !== undefined) {
      if (dto.parentId === null) {
        // Removing parent - set path to just the name
        path = existing.name;
      } else {
        const parent = await this.prisma.category.findUnique({
          where: { businessId_id: { businessId, id: dto.parentId } },
        });

        if (!parent) {
          throw new NotFoundException('Parent category not found');
        }

        if (parent.archivedAt) {
          throw new ConflictException('Cannot set archived parent category');
        }

        if (parent.id === categoryId) {
          throw new ConflictException('Category cannot be its own parent');
        }

        // Check for circular reference
        if (await this.isDescendant(categoryId, dto.parentId, businessId)) {
          throw new ConflictException('Circular reference detected in category hierarchy');
        }

        path = `${parent.path || parent.name} > ${existing.name}`;
      }
    }

    // Update name and recalculate path if name changed. Use the effective
    // parent (dto.parentId when provided, otherwise the existing one) so a
    // simultaneous reparent+rename does not rebuild the path from the stale
    // parent.
    if (dto.name && dto.name !== existing.name) {
      const effectiveParentId = dto.parentId !== undefined ? dto.parentId : existing.parentId;
      const parentPath = effectiveParentId
        ? await this.getParentPath(effectiveParentId, businessId)
        : '';
      path = parentPath ? `${parentPath} > ${dto.name}` : dto.name;
    }

    // Update category
    const updated = await this.prisma.category.update({
      where: { businessId_id: { businessId, id: categoryId } },
      data: {
        name: dto.name,
        parentId: dto.parentId,
        path,
        sortOrder: dto.sortOrder,
      },
    });

    // Update paths of all descendants
    if (dto.name || dto.parentId !== undefined) {
      if (path) {
        await this.updateDescendantPaths(categoryId, path, businessId);
      }
    }

    // Create audit event
    await this.prisma.auditEvent.create({
      data: {
        businessId,
        actorType: AuditActorType.USER,
        actorUserId,
        actorMembershipId,
        action: 'category.updated',
        targetType: 'Category',
        targetId: categoryId,
        outcome: AuditOutcome.SUCCESS,
        before: { category: existing },
        after: { category: updated },
        occurredAt: new Date(),
      },
    });

    return this.toDto(updated);
  }

  /**
   * Archive a category (soft delete)
   */
  async archiveCategory(
    businessId: string,
    categoryId: string,
    dto: { archived: boolean },
    actorUserId: string,
    actorMembershipId: string,
  ): Promise<CategoryDto> {
    const existing = await this.prisma.category.findUnique({
      where: { businessId_id: { businessId, id: categoryId } },
    });

    if (!existing) {
      throw new NotFoundException('Category not found');
    }

    const archivedAt = dto.archived ? new Date() : null;

    // Archive or restore category
    const updated = await this.prisma.category.update({
      where: { businessId_id: { businessId, id: categoryId } },
      data: { archivedAt },
    });

    // Create audit event
    await this.prisma.auditEvent.create({
      data: {
        businessId,
        actorType: AuditActorType.USER,
        actorUserId,
        actorMembershipId,
        action: dto.archived ? 'category.archived' : 'category.restored',
        targetType: 'Category',
        targetId: categoryId,
        outcome: AuditOutcome.SUCCESS,
        before: { category: existing },
        after: { category: updated },
        occurredAt: new Date(),
      },
    });

    return this.toDto(updated);
  }

  /**
   * Check if a category is a descendant of another
   */
  private async isDescendant(
    categoryId: string,
    potentialAncestorId: string,
    businessId: string,
  ): Promise<boolean> {
    let current = await this.prisma.category.findUnique({
      where: { businessId_id: { businessId, id: potentialAncestorId } },
      select: { parentId: true },
    });

    while (current && current.parentId) {
      if (current.parentId === categoryId) {
        return true;
      }
      current = await this.prisma.category.findUnique({
        where: { businessId_id: { businessId, id: current.parentId } },
        select: { parentId: true },
      });
    }

    return false;
  }

  /**
   * Get the path of a parent category
   */
  private async getParentPath(parentId: string, businessId: string): Promise<string> {
    const parent = await this.prisma.category.findUnique({
      where: { businessId_id: { businessId, id: parentId } },
      select: { path: true, name: true },
    });

    if (!parent) {
      return '';
    }

    return parent.path ?? parent.name;
  }

  /**
   * Update paths of all descendants after parent path change
   */
  private async updateDescendantPaths(
    categoryId: string,
    newPath: string,
    businessId: string,
  ): Promise<void> {
    const descendants = await this.prisma.category.findMany({
      where: { businessId, parentId: categoryId },
      select: { id: true, name: true },
    });

    for (const descendant of descendants) {
      const descendantPath = `${newPath} > ${descendant.name}`;
      await this.prisma.category.update({
        where: { businessId_id: { businessId, id: descendant.id } },
        data: { path: descendantPath },
      });

      // Recursively update nested descendants
      await this.updateDescendantPaths(descendant.id, descendantPath, businessId);
    }
  }

  /**
   * Convert Prisma model to DTO
   */
  private toDto(
    category: Prisma.CategoryGetPayload<Record<string, never>>,
    children?: Prisma.CategoryGetPayload<Record<string, never>>[],
  ): CategoryDto {
    return {
      id: category.id,
      businessId: category.businessId,
      parentId: category.parentId,
      slug: category.slug,
      name: category.name,
      path: category.path,
      sortOrder: category.sortOrder,
      status: (category.archivedAt ? 'ARCHIVED' : 'ACTIVE') as CategoryStatus,
      archivedAt: category.archivedAt,
      createdAt: category.createdAt,
      updatedAt: category.updatedAt,
      children: children ? children.map((c) => this.toDto(c)) : undefined,
    };
  }
}
