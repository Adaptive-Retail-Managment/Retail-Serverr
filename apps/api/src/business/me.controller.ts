import { Controller, Get, UseGuards, HttpCode, HttpStatus, Req } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { MembershipService } from './services/membership.service';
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
    trialEndsAt: Date | null;
    featureKeys: string[];
    branchLimit: number | null;
  } | null;
}

/**
 * Authenticated-user surface (`/v1/me/*`) — distinct from `/v1/businesses`
 * which is the tenant-scoped resource collection.
 */
@ApiTags('me')
@Controller('v1/me')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class MeController {
  constructor(private readonly membershipService: MembershipService) {}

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
}
