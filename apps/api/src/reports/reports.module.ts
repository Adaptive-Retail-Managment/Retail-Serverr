import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { BusinessModule } from '../business/business.module';
import { DatabaseModule } from '../database/prisma.module';
import { ReportsController } from './controllers/reports.controller';
import { ReportsService } from './services/reports.service';

/**
 * Reports & Business Intelligence Module
 *
 * This module provides reporting capabilities for the Adaptive Retail Management platform.
 * It follows the existing authorization patterns and uses Prisma for efficient database queries.
 *
 * NOTE: Permission-based authorization requires role and permission seed data to be populated.
 * The following permissions are used (from prisma/seed.ts):
 * - report.view: Permission to view business-level reports (BUSINESS scope)
 * - report.branch: Permission to view branch-level reports (BRANCH scope)
 *
 * Permission Mapping:
 * - Business-wide reports use: report.view
 * - Branch-scoped reports use: report.branch
 *
 * BranchAccessGuard is always used alongside report.branch to enforce branch-level access control.
 * The permission alone does not grant access to branches; the guard validates actual branch assignments.
 *
 * Architecture:
 * - All reports enforce business-level isolation via BusinessAccessGuard
 * - Branch-scoped reports enforce branch access via BranchAccessGuard (on endpoints with branchId in route)
 * - Permission-based access via PermissionGuard and @RequirePermissions decorator
 * - Reports query raw transaction tables (fact tables not yet populated)
 * - Date-range filtering is required for all reports
 * - Pagination is supported for large result sets
 *
 * Implementation Status:
 * - Milestone 1: Reports foundation and authorization (COMPLETE)
 * - Milestone 2: Inventory reports (PENDING)
 * - Milestone 3: Product and category reports (PENDING)
 * - Milestone 4: Dashboard foundation (PENDING)
 * - Milestone 5: Testing, verification, and documentation (PENDING)
 */
@Module({
  imports: [IdentityModule, BusinessModule, DatabaseModule],
  controllers: [ReportsController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
