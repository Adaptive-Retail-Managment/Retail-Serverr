import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
  Req,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { CategoryService } from '../services/category.service';
import { BusinessAccessGuard } from '../../business/guards/business-access.guard';
import { PermissionGuard } from '../../business/guards/permission.guard';
import {
  RequireAnyPermissions,
  RequirePermissions,
} from '../../business/decorators/require-permissions.decorator';
import {
  CreateCategoryDto,
  UpdateCategoryDto,
  ArchiveCategoryDto,
  CategoryDto,
  ListCategoriesQueryDto,
} from '../dto/category.dto';

interface AuthenticatedRequest {
  user: { userId: string; membershipId: string; businessId: string };
}

@ApiTags('products')
@Controller('api/v1/products/categories')
@UseGuards(BusinessAccessGuard, PermissionGuard)
@ApiBearerAuth()
export class CategoryController {
  constructor(private readonly categoryService: CategoryService) {}

  @Get()
  @RequireAnyPermissions('catalog.view', 'catalog.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List categories for the business' })
  @ApiResponse({ status: 200, description: 'List of categories', type: [CategoryDto] })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  async listCategories(
    @Req() req: AuthenticatedRequest,
    @Query() query: ListCategoriesQueryDto,
  ): Promise<CategoryDto[]> {
    return this.categoryService.listCategories(req.user.businessId, query);
  }

  @Get(':categoryId')
  @RequireAnyPermissions('catalog.view', 'catalog.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get a category by ID' })
  @ApiResponse({ status: 200, description: 'Category details', type: CategoryDto })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Category not found' })
  async getCategory(
    @Req() req: AuthenticatedRequest,
    @Param('categoryId') categoryId: string,
    @Query('includeChildren') includeChildren?: string,
  ): Promise<CategoryDto> {
    return this.categoryService.getCategory(
      req.user.businessId,
      categoryId,
      includeChildren === 'true',
    );
  }

  @Post()
  @RequirePermissions('catalog.manage')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new category' })
  @ApiResponse({ status: 201, description: 'Category created successfully', type: CategoryDto })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 409, description: 'Category with slug already exists' })
  async createCategory(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateCategoryDto,
  ): Promise<CategoryDto> {
    return this.categoryService.createCategory(
      req.user.businessId,
      dto,
      req.user.userId,
      req.user.membershipId,
    );
  }

  @Patch(':categoryId')
  @RequirePermissions('catalog.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update a category' })
  @ApiResponse({ status: 200, description: 'Category updated successfully', type: CategoryDto })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Category not found' })
  async updateCategory(
    @Req() req: AuthenticatedRequest,
    @Param('categoryId') categoryId: string,
    @Body() dto: UpdateCategoryDto,
  ): Promise<CategoryDto> {
    return this.categoryService.updateCategory(
      req.user.businessId,
      categoryId,
      dto,
      req.user.userId,
      req.user.membershipId,
    );
  }

  @Patch(':categoryId/archive')
  @RequirePermissions('catalog.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive or restore a category' })
  @ApiResponse({ status: 200, description: 'Category archive status updated', type: CategoryDto })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Category not found' })
  async archiveCategory(
    @Req() req: AuthenticatedRequest,
    @Param('categoryId') categoryId: string,
    @Body() dto: ArchiveCategoryDto,
  ): Promise<CategoryDto> {
    return this.categoryService.archiveCategory(
      req.user.businessId,
      categoryId,
      dto,
      req.user.userId,
      req.user.membershipId,
    );
  }
}
