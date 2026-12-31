import {
  Controller,
  Get,
  Post,
  Param,
  UseGuards,
  HttpCode,
  HttpStatus,
  Req,
  Res,
  Body,
  Patch,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { MembershipService } from './services/membership.service';
import { OnboardingService } from './services/onboarding.service';
import { BusinessOnboardingService } from './services/business-onboarding.service';
import { BusinessAccessGuard } from './guards/business-access.guard';
import { BusinessSummaryDto } from './dto/business-summary.dto';
import { BranchSummaryDto } from './dto/branch-summary.dto';
import { BusinessContextDto } from './dto/business-context.dto';
import { CreateBusinessDto } from './dto/create-business.dto';
import { CreateBusinessOnboardingDto } from './dto/create-business-onboarding.dto';
import { CreateBranchDto } from './dto/create-branch.dto';
import { UpdateBusinessDto } from './dto/update-business.dto';
import { setRefreshCookie, type CookieBearingResponse } from '../identity/auth-cookies';
import { JwtAuthGuard, Public } from '../identity/guards/jwt-auth.guard';

interface AuthenticatedRequest {
  user: { userId: string };
}

interface HeaderResponse {
  setHeader: (name: string, value: string) => void;
}

@ApiTags('business')
@Controller('v1/businesses')
export class BusinessController {
  constructor(
    private readonly membershipService: MembershipService,
    private readonly onboardingService: OnboardingService,
    private readonly businessOnboardingService: BusinessOnboardingService,
  ) {}

  /**
   * Public combined register + business onboarding (upstream contract).
   * The refresh token is transported ONLY via the httpOnly cookie — never
   * in the response body (P0 contract).
   */
  @Post('onboarding')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60000 } }) // 5 requests per minute
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new business with owner and default branch' })
  @ApiResponse({ status: 201, description: 'Business created successfully' })
  @ApiResponse({ status: 409, description: 'Email or slug already exists' })
  @ApiResponse({ status: 429, description: 'Too many requests' })
  async createBusinessOnboarding(
    @Body() dto: CreateBusinessOnboardingDto,
    @Res({ passthrough: true }) res: CookieBearingResponse,
  ) {
    const result = await this.onboardingService.createBusinessWithOwner(dto);
    setRefreshCookie(res, result.tokens.refreshToken);
    const { refreshToken: _rt, ...tokens } = result.tokens;
    return { ...result, tokens };
  }

  /** Authenticated business creation — caller becomes Owner (P0 contract). */
  @Post()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a business; the caller becomes its Owner' })
  @ApiResponse({ status: 201, description: 'Business created' })
  @ApiResponse({ status: 400, description: 'Invalid input or platform not initialized' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async createBusiness(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateBusinessDto,
    @Res({ passthrough: true }) res: HeaderResponse,
  ) {
    const created = await this.businessOnboardingService.createBusiness(req.user.userId, dto);
    res.setHeader('Location', `/api/v1/businesses/${created.business.id}`);
    return created;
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
  async createBranch(
    @Param('businessId') businessId: string,
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateBranchDto,
  ) {
    return this.onboardingService.createBranch(req.user.userId, businessId, dto.name, dto.code);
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
    @Req() req: AuthenticatedRequest,
    @Body() body: { status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED' },
  ) {
    return this.onboardingService.updateBusinessStatus(req.user.userId, businessId, body.status);
  }

  @Patch(':businessId')
  @UseGuards(JwtAuthGuard, BusinessAccessGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update business information (OWNER only)' })
  @ApiResponse({ status: 200, description: 'Business updated' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - not an owner' })
  async updateBusiness(
    @Param('businessId') businessId: string,
    @Req() req: AuthenticatedRequest,
    @Body() dto: UpdateBusinessDto,
  ) {
    return this.businessOnboardingService.updateBusiness(req.user.userId, businessId, dto);
  }

  @Patch('branches/:branchId/status')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update branch status' })
  @ApiResponse({ status: 200, description: 'Branch status updated' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - no access to the branch' })
  @ApiResponse({ status: 404, description: 'Branch not found' })
  async updateBranchStatus(
    @Param('branchId') branchId: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: { isActive: boolean },
  ) {
    return this.onboardingService.updateBranchStatus(req.user.userId, branchId, body.isActive);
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
