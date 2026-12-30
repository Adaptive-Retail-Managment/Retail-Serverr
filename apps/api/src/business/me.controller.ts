import { Controller, Get, UseGuards, HttpCode, HttpStatus, Req } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { MembershipService } from './services/membership.service';
import { MultiBusinessDiscountService } from '../payments/multi-business-discount.service';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';

interface AuthenticatedRequest {
  user: { userId: string };
}

interface MyBusinessEntry {
  businessId: string;
  name: string;
  businessType: string;
  role: string;
  branchAccess: 'all' | string[];
  lastUsedAt: null;
  /** Plan entitlement summary for client-side UX gating (server enforces). */
  subscription: {
    planCode: string;
    planName: string;
    status: string;
    billingCycle: string;
    trialEndsAt: Date | null;
    currentPeriodEnd: Date | null;
    featureKeys: string[];
    branchLimit: number | null;
  } | null;
}

/**
 * Authenticated-user surface (`/api/v1/me/*`) — distinct from `/api/v1/businesses`
 * which is the tenant-scoped resource collection.
 */
@ApiTags('me')
@Controller('v1/me')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class MeController {
  constructor(
    private readonly membershipService: MembershipService,
    private readonly discounts: MultiBusinessDiscountService,
  ) {}

  @Get('businesses')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List businesses the authenticated user belongs to' })
  @ApiResponse({ status: 200, description: 'Membership list' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async listMyBusinesses(@Req() req: AuthenticatedRequest): Promise<MyBusinessEntry[]> {
    const businesses = await this.membershipService.getUserBusinesses(req.user.userId);
    const entries: MyBusinessEntry[] = [];
    for (const b of businesses) {
      const assignments = await this.membershipService.getBranchAssignmentIds(
        req.user.userId,
        b.id,
      );
      entries.push({
        businessId: b.id,
        name: b.name,
        businessType: b.type,
        role: b.roleCode,
        // No explicit assignments → unrestricted ('all'), matching the
        // branch-access semantics used by getAccessibleBranches.
        branchAccess: assignments.length === 0 ? 'all' : assignments,
        lastUsedAt: null,
        subscription: b.subscription,
      });
    }
    return entries;
  }

  /**
   * Owner portfolio: every business the user belongs to with its plan
   * summary, plus the caller's current multi-business discount resolution.
   * Per-business data stays tenant-scoped — this only aggregates what the
   * caller already sees via /api/v1/me/businesses.
   */
  @Get('portfolio')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Owner portfolio: businesses, plans and discount tier' })
  @ApiResponse({ status: 200, description: 'Portfolio overview' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getPortfolio(@Req() req: AuthenticatedRequest) {
    const businesses = await this.membershipService.getUserBusinesses(req.user.userId);
    const discount = await this.discounts.resolveDiscount(req.user.userId);
    return {
      businesses: businesses.map((b) => ({
        businessId: b.id,
        name: b.name,
        slug: b.slug,
        businessType: b.type,
        status: b.status,
        role: b.roleCode,
        isOwner: b.isOwner,
        joinedAt: b.joinedAt,
        subscription: b.subscription
          ? {
              planCode: b.subscription.planCode,
              planName: b.subscription.planName,
              status: b.subscription.status,
              billingCycle: b.subscription.billingCycle,
              trialEndsAt: b.subscription.trialEndsAt,
              currentPeriodEnd: b.subscription.currentPeriodEnd,
            }
          : null,
      })),
      discount,
    };
  }
}
