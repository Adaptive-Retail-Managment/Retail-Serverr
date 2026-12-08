import { Controller, Get, Param, UseGuards, HttpCode, HttpStatus, Req } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { MembershipService } from './services/membership.service';
import { BusinessAccessGuard } from './guards/business-access.guard';
import { BusinessSummaryDto } from './dto/business-summary.dto';
import { BranchSummaryDto } from './dto/branch-summary.dto';
import { BusinessContextDto } from './dto/business-context.dto';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';

interface AuthenticatedRequest {
  user: { userId: string };
}

@ApiTags('business')
@Controller('v1/businesses')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class BusinessController {
  constructor(private readonly membershipService: MembershipService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List businesses the authenticated user has access to' })
  @ApiResponse({ status: 200, description: 'List of businesses' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async listBusinesses(@Req() req: AuthenticatedRequest): Promise<BusinessSummaryDto[]> {
    return this.membershipService.getUserBusinesses(req.user.userId);
  }

  @Get(':businessId/branches')
  @UseGuards(BusinessAccessGuard)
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

  @Get(':businessId/context')
  @UseGuards(BusinessAccessGuard)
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
