import {
  Controller,
  Get,
  Post,
  Param,
  UseGuards,
  HttpCode,
  HttpStatus,
  Req,
  Body,
  Patch,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { MembershipService } from './services/membership.service';
import { OnboardingService } from './services/onboarding.service';
import { BusinessAccessGuard } from './guards/business-access.guard';
import { BusinessSummaryDto } from './dto/business-summary.dto';
import { BranchSummaryDto } from './dto/branch-summary.dto';
import { BusinessContextDto } from './dto/business-context.dto';
import { CreateBusinessDto } from './dto/create-business.dto';
import { CreateBranchDto } from './dto/create-branch.dto';
import { JwtAuthGuard, Public } from '../identity/guards/jwt-auth.guard';

interface AuthenticatedRequest {
  user: { userId: string };
}

@ApiTags('business')
@Controller('v1/businesses')
export class BusinessController {
  constructor(
    private readonly membershipService: MembershipService,
    private readonly onboardingService: OnboardingService,
  ) {}

  @Post('onboarding')
  @Public()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new business with owner and default branch' })
  @ApiResponse({ status: 201, description: 'Business created successfully' })
  @ApiResponse({ status: 409, description: 'Email or slug already exists' })
  async createBusiness(@Body() dto: CreateBusinessDto) {
    return this.onboardingService.createBusinessWithOwner(dto);
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List businesses the authenticated user has access to' })
  @ApiResponse({ status: 200, description: 'List of businesses' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async listBusinesses(@Req() req: AuthenticatedRequest): Promise<BusinessSummaryDto[]> {
    return this.membershipService.getUserBusinesses(req.user.userId);
  }

  @Post(':businessId/branches')
  @UseGuards(JwtAuthGuard, BusinessAccessGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new branch for a business' })
  @ApiResponse({ status: 201, description: 'Branch created successfully' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - no access to business' })
  async createBranch(@Param('businessId') businessId: string, @Body() dto: CreateBranchDto) {
    return this.onboardingService.createBranch(businessId, dto.name, dto.code);
  }

  @Get(':businessId/branches')
  @UseGuards(JwtAuthGuard, BusinessAccessGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List branches for a business the user has access to' })
  @ApiResponse({ status: 200, description: 'List of branches' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - no access to business' })
  async listBranches(
    @Param('businessId') businessId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<BranchSummaryDto[]> {
    return this.membershipService.getAccessibleBranches(req.user.userId, businessId);
  }

  @Patch(':businessId/status')
  @UseGuards(JwtAuthGuard, BusinessAccessGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update business status' })
  @ApiResponse({ status: 200, description: 'Business status updated' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - no access to business' })
  async updateBusinessStatus(
    @Param('businessId') businessId: string,
    @Body() body: { status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED' },
  ) {
    return this.onboardingService.updateBusinessStatus(businessId, body.status);
  }

  @Patch('branches/:branchId/status')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update branch status' })
  @ApiResponse({ status: 200, description: 'Branch status updated' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async updateBranchStatus(
    @Param('branchId') branchId: string,
    @Body() body: { isActive: boolean },
  ) {
    return this.onboardingService.updateBranchStatus(branchId, body.isActive);
  }

  @Get(':businessId/context')
  @UseGuards(JwtAuthGuard, BusinessAccessGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get business context including membership, branches, and permissions' })
  @ApiResponse({ status: 200, description: 'Business context' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - no access to business' })
  @ApiResponse({ status: 404, description: 'Business not found' })
  async getBusinessContext(
    @Param('businessId') businessId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<BusinessContextDto> {
    return this.membershipService.getBusinessContext(req.user.userId, businessId);
  }
}
