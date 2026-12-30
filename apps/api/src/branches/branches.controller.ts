import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Req,
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { BranchesService } from './branches.service';
import { CreateBranchDto, UpdateBranchDto, BranchDto, BranchDetailDto } from './dto';

interface AuthenticatedRequest {
  user: { userId: string };
}

@ApiTags('branches')
@Controller('api/v1/businesses/:businessId/branches')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class BranchesController {
  constructor(private readonly branchesService: BranchesService) {}

  @Get()
  @ApiOperation({ summary: 'List all branches for a business the user has access to' })
  @ApiResponse({ status: 200, description: 'List of branches', type: [BranchDto] })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - no access to business' })
  async listBranches(
    @Param('businessId') businessId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<BranchDto[]> {
    return this.branchesService.listBranches(req.user.userId, businessId);
  }

  @Get(':branchId')
  @ApiOperation({ summary: 'Get a single branch with detailed statistics' })
  @ApiResponse({ status: 200, description: 'Branch details', type: BranchDetailDto })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - no access to branch' })
  @ApiResponse({ status: 404, description: 'Branch not found' })
  async getBranch(
    @Param('businessId') businessId: string,
    @Param('branchId') branchId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<BranchDetailDto> {
    return this.branchesService.getBranch(req.user.userId, businessId, branchId);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new branch (OWNER only)' })
  @ApiResponse({ status: 201, description: 'Branch created', type: BranchDto })
  @ApiResponse({ status: 400, description: 'Validation error or quota exceeded' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - not an owner' })
  async createBranch(
    @Param('businessId') businessId: string,
    @Body() dto: CreateBranchDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<BranchDto> {
    return this.branchesService.createBranch(req.user.userId, businessId, dto);
  }

  @Put(':branchId')
  @ApiOperation({ summary: 'Update a branch (OWNER only)' })
  @ApiResponse({ status: 200, description: 'Branch updated', type: BranchDto })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - not an owner' })
  @ApiResponse({ status: 404, description: 'Branch not found' })
  async updateBranch(
    @Param('businessId') businessId: string,
    @Param('branchId') branchId: string,
    @Body() dto: UpdateBranchDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<BranchDto> {
    return this.branchesService.updateBranch(req.user.userId, businessId, branchId, dto);
  }

  @Post(':branchId/deactivate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Deactivate a branch (OWNER only)' })
  @ApiResponse({ status: 200, description: 'Branch deactivated', type: BranchDto })
  @ApiResponse({ status: 400, description: 'Cannot deactivate (active sessions, etc.)' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - not an owner' })
  @ApiResponse({ status: 404, description: 'Branch not found' })
  async deactivateBranch(
    @Param('businessId') businessId: string,
    @Param('branchId') branchId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<BranchDto> {
    return this.branchesService.deactivateBranch(req.user.userId, businessId, branchId);
  }

  @Post(':branchId/reactivate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reactivate a branch (OWNER only)' })
  @ApiResponse({ status: 200, description: 'Branch reactivated', type: BranchDto })
  @ApiResponse({ status: 400, description: 'Cannot reactivate (quota exceeded, etc.)' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - not an owner' })
  @ApiResponse({ status: 404, description: 'Branch not found' })
  async reactivateBranch(
    @Param('businessId') businessId: string,
    @Param('branchId') branchId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<BranchDto> {
    return this.branchesService.reactivateBranch(req.user.userId, businessId, branchId);
  }

  @Delete(':branchId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a branch (OWNER only, high risk)' })
  @ApiResponse({ status: 204, description: 'Branch deleted' })
  @ApiResponse({ status: 400, description: 'Cannot delete (has historical records)' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - not an owner' })
  @ApiResponse({ status: 404, description: 'Branch not found' })
  async deleteBranch(
    @Param('businessId') businessId: string,
    @Param('branchId') branchId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<void> {
    await this.branchesService.deleteBranch(req.user.userId, businessId, branchId);
  }
}
