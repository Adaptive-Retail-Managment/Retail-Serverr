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
import { BrandService } from '../services/brand.service';
import { BusinessAccessGuard } from '../../business/guards/business-access.guard';
import { PermissionGuard } from '../../business/guards/permission.guard';
import {
  RequireAnyPermissions,
  RequirePermissions,
} from '../../business/decorators/require-permissions.decorator';
import {
  CreateBrandDto,
  UpdateBrandDto,
  ArchiveBrandDto,
  BrandDto,
  ListBrandsQueryDto,
} from '../dto/brand.dto';

interface AuthenticatedRequest {
  user: { userId: string; membershipId: string; businessId: string };
}

@ApiTags('products')
@Controller('api/v1/products/brands')
@UseGuards(BusinessAccessGuard, PermissionGuard)
@ApiBearerAuth()
export class BrandController {
  constructor(private readonly brandService: BrandService) {}

  @Get()
  @RequireAnyPermissions('catalog.view', 'catalog.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List brands for the business' })
  @ApiResponse({ status: 200, description: 'List of brands', type: [BrandDto] })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  async listBrands(
    @Req() req: AuthenticatedRequest,
    @Query() query: ListBrandsQueryDto,
  ): Promise<BrandDto[]> {
    return this.brandService.listBrands(req.user.businessId, query);
  }

  @Get(':brandId')
  @RequireAnyPermissions('catalog.view', 'catalog.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get a brand by ID' })
  @ApiResponse({ status: 200, description: 'Brand details', type: BrandDto })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Brand not found' })
  async getBrand(
    @Req() req: AuthenticatedRequest,
    @Param('brandId') brandId: string,
  ): Promise<BrandDto> {
    return this.brandService.getBrand(req.user.businessId, brandId);
  }

  @Post()
  @RequirePermissions('catalog.manage')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new brand' })
  @ApiResponse({ status: 201, description: 'Brand created successfully', type: BrandDto })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 409, description: 'Brand with code already exists' })
  async createBrand(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateBrandDto,
  ): Promise<BrandDto> {
    return this.brandService.createBrand(
      req.user.businessId,
      dto,
      req.user.userId,
      req.user.membershipId,
    );
  }

  @Patch(':brandId')
  @RequirePermissions('catalog.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update a brand' })
  @ApiResponse({ status: 200, description: 'Brand updated successfully', type: BrandDto })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Brand not found' })
  async updateBrand(
    @Req() req: AuthenticatedRequest,
    @Param('brandId') brandId: string,
    @Body() dto: UpdateBrandDto,
  ): Promise<BrandDto> {
    return this.brandService.updateBrand(
      req.user.businessId,
      brandId,
      dto,
      req.user.userId,
      req.user.membershipId,
    );
  }

  @Patch(':brandId/archive')
  @RequirePermissions('catalog.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive or restore a brand' })
  @ApiResponse({ status: 200, description: 'Brand archive status updated', type: BrandDto })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Brand not found' })
  async archiveBrand(
    @Req() req: AuthenticatedRequest,
    @Param('brandId') brandId: string,
    @Body() dto: ArchiveBrandDto,
  ): Promise<BrandDto> {
    return this.brandService.archiveBrand(
      req.user.businessId,
      brandId,
      dto,
      req.user.userId,
      req.user.membershipId,
    );
  }
}
