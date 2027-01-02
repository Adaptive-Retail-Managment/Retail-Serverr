import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { BusinessAccessGuard } from '../../business/guards/business-access.guard';
import { PermissionGuard } from '../../business/guards/permission.guard';
import {
  RequireAnyPermissions,
  RequirePermissions,
} from '../../business/decorators/require-permissions.decorator';
import { CategoryService } from '../services/category.service';
import { BrandService } from '../services/brand.service';
import { ProductService } from '../services/product.service';
import { CatalogReferenceService } from '../services/catalog-reference.service';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { BrandDto, ListBrandsQueryDto } from '../dto/brand.dto';
import {
  CreateCategoryDto,
  UpdateCategoryDto,
  CategoryDto,
  ArchiveCategoryDto,
} from '../dto/category.dto';
import {
  CreateProductDto,
  ListProductsQueryDto,
  ProductDto,
  ProductListDto,
  SetProductStatusDto,
  UpdateProductDto,
} from '../dto/product.dto';

interface AuthenticatedRequest {
  user: { userId: string; membershipId: string; businessId: string };
}

class CreateBrandByNameDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name!: string;
}

class BrandReferenceQueryDto {
  @ApiProperty({ description: 'Search term for brand name', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  q?: string;
}

@ApiTags('products')
@Controller('v1/businesses/:businessId/products')
@UseGuards(BusinessAccessGuard, PermissionGuard)
@ApiBearerAuth()
export class ProductController {
  constructor(
    private readonly productService: ProductService,
    private readonly categoryService: CategoryService,
    private readonly brandService: BrandService,
    private readonly referenceService: CatalogReferenceService,
  ) {}

  @Get()
  @RequireAnyPermissions('catalog.view', 'catalog.manage')
  @ApiOperation({ summary: 'List products with search, filters and pagination' })
  async list(
    @Param('businessId') businessId: string,
    @Query() query: ListProductsQueryDto,
  ): Promise<ProductListDto> {
    return this.productService.listProducts(businessId, query);
  }

  @Get('summary')
  @RequireAnyPermissions('catalog.view', 'catalog.manage')
  @ApiOperation({ summary: 'Product catalog summary counts' })
  async summary(@Param('businessId') businessId: string) {
    return this.productService.getSummary(businessId);
  }

  // Category passthrough — the standalone /api/v1/products/categories routes
  // carry no :businessId param, which BusinessAccessGuard requires. These
  // business-scoped aliases delegate to the same CategoryService.
  @Get('categories')
  @RequireAnyPermissions('catalog.view', 'catalog.manage')
  @ApiOperation({ summary: 'List categories for the business' })
  async listCategories(@Param('businessId') businessId: string): Promise<CategoryDto[]> {
    return this.categoryService.listCategories(businessId, {});
  }

  @Post('categories')
  @RequirePermissions('catalog.manage')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a category' })
  async createCategory(
    @Param('businessId') businessId: string,
    @Body() dto: CreateCategoryDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<CategoryDto> {
    return this.categoryService.createCategory(
      businessId,
      dto,
      req.user.userId,
      req.user.membershipId,
    );
  }

  @Patch('categories/:categoryId')
  @RequirePermissions('catalog.manage')
  @ApiOperation({ summary: 'Update a category' })
  async updateCategory(
    @Param('businessId') businessId: string,
    @Param('categoryId') categoryId: string,
    @Body() dto: UpdateCategoryDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<CategoryDto> {
    return this.categoryService.updateCategory(
      businessId,
      categoryId,
      dto,
      req.user.userId,
      req.user.membershipId,
    );
  }

  @Patch('categories/:categoryId/archive')
  @RequirePermissions('catalog.manage')
  @ApiOperation({ summary: 'Archive or restore a category' })
  async archiveCategory(
    @Param('businessId') businessId: string,
    @Param('categoryId') categoryId: string,
    @Body() dto: ArchiveCategoryDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<CategoryDto> {
    return this.categoryService.archiveCategory(
      businessId,
      categoryId,
      dto,
      req.user.userId,
      req.user.membershipId,
    );
  }

  // Brand passthrough — same :businessId constraint as categories above.
  @Get('brands')
  @RequireAnyPermissions('catalog.view', 'catalog.manage')
  @ApiOperation({ summary: 'List brands for the business' })
  async listBrands(
    @Param('businessId') businessId: string,
    @Query() query: ListBrandsQueryDto,
  ): Promise<BrandDto[]> {
    return this.brandService.listBrands(businessId, query);
  }

  @Post('brands')
  @RequirePermissions('catalog.manage')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Find or create a business brand by name' })
  async createBrandByName(
    @Param('businessId') businessId: string,
    @Body() dto: CreateBrandByNameDto,
  ): Promise<BrandDto> {
    return this.brandService.upsertBrandByName(businessId, dto.name);
  }

  @Get('brands/reference')
  @RequireAnyPermissions('catalog.view', 'catalog.manage')
  @ApiOperation({ summary: 'List shared brand references for the business industry' })
  async listBrandReferences(
    @Param('businessId') businessId: string,
    @Query() query: BrandReferenceQueryDto,
  ) {
    return this.referenceService.listBrandReferences(businessId, query.q);
  }

  // Industry reference data — templates are shared rows filtered by the
  // business's own industry; units/attribute definitions are business-owned.
  @Get('templates')
  @RequireAnyPermissions('catalog.view', 'catalog.manage')
  @ApiOperation({ summary: 'List product templates for the business industry' })
  async listTemplates(@Param('businessId') businessId: string) {
    return this.referenceService.listTemplates(businessId);
  }

  @Get('product-types')
  @RequireAnyPermissions('catalog.view', 'catalog.manage')
  @ApiOperation({ summary: 'List retail product types for the business industry' })
  async listProductTypes(@Param('businessId') businessId: string) {
    return this.referenceService.listProductTypes(businessId);
  }

  @Get('units')
  @RequireAnyPermissions('catalog.view', 'catalog.manage')
  @ApiOperation({ summary: 'List units of measurement for the business' })
  async listUnits(@Param('businessId') businessId: string) {
    return this.referenceService.listUnits(businessId);
  }

  @Get('attribute-definitions')
  @RequireAnyPermissions('catalog.view', 'catalog.manage')
  @ApiOperation({ summary: 'List PRODUCT attribute definitions for the business' })
  async listAttributeDefinitions(@Param('businessId') businessId: string) {
    return this.referenceService.listAttributeDefinitions(businessId);
  }

  @Get(':productId')
  @RequireAnyPermissions('catalog.view', 'catalog.manage')
  @ApiOperation({ summary: 'Get a product by ID' })
  async get(
    @Param('businessId') businessId: string,
    @Param('productId') productId: string,
  ): Promise<ProductDto> {
    return this.productService.getProduct(businessId, productId);
  }

  @Post()
  @RequirePermissions('catalog.manage')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a product' })
  async create(
    @Param('businessId') businessId: string,
    @Body() dto: CreateProductDto,
  ): Promise<ProductDto> {
    return this.productService.createProduct(businessId, dto);
  }

  @Patch(':productId')
  @RequirePermissions('catalog.manage')
  @ApiOperation({ summary: 'Update a product' })
  async update(
    @Param('businessId') businessId: string,
    @Param('productId') productId: string,
    @Body() dto: UpdateProductDto,
  ): Promise<ProductDto> {
    return this.productService.updateProduct(businessId, productId, dto);
  }

  @Patch(':productId/status')
  @RequirePermissions('catalog.manage')
  @ApiOperation({ summary: 'Archive or restore a product' })
  async setStatus(
    @Param('businessId') businessId: string,
    @Param('productId') productId: string,
    @Body() dto: SetProductStatusDto,
    @Req() _req: AuthenticatedRequest,
  ): Promise<ProductDto> {
    return this.productService.setProductStatus(businessId, productId, dto.status);
  }
}
