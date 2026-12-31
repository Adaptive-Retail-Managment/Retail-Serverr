import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  Req,
  UseGuards,
  HttpCode,
  HttpStatus,
  Logger,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { BusinessAccessGuard } from '../business/guards/business-access.guard';
import { PermissionGuard } from '../business/guards/permission.guard';
import { RequirePermissions } from '../business/decorators/require-permissions.decorator';
import { PlanFeatureGuard, RequirePlanFeature } from '../entitlements/plan-feature.guard';
import { ForecastService } from './services/forecast.service';
import { SalesDataService } from './services/sales-data.service';
import { MembershipService } from '../business/services/membership.service';
import { OpenAiService } from './services/openai.service';
import { FinancialInsightsService } from './services/financial-insights.service';
import { InsightSummaryDto } from './dto/insight-summary.dto';
import { FinancialInsightsRequestDto } from './dto/financial-insights.dto';
import { GenerateForecastDto, GetForecastsQueryDto } from './dto/forecast.dto';

interface AuthenticatedRequest {
  user: { userId: string };
}

/**
 * AI-powered retail intelligence API.
 *
 * Endpoints:
 * - Demand forecasting (statistical, deterministic)
 * - Sales intelligence summaries
 * - Top-selling product insights
 *
 * Authorization:
 * - All endpoints require authentication (JwtAuthGuard)
 * - Business membership validation (BusinessAccessGuard)
 * - Permission checking (PermissionGuard, ai.insights)
 * - Branch scoping for managers
 *
 * Notes:
 * - OpenAI-backed assistant and retail-intelligence endpoints are NOT yet
 *   implemented. When added they must follow the same guard chain.
 */
@Controller('api/v1/businesses/:businessId/ai')
@UseGuards(JwtAuthGuard, BusinessAccessGuard, PermissionGuard, PlanFeatureGuard)
@RequirePlanFeature('ai_insights')
export class AiController {
  private readonly logger = new Logger(AiController.name);

  constructor(
    private readonly forecastService: ForecastService,
    private readonly salesData: SalesDataService,
    private readonly membership: MembershipService,
    private readonly openAi: OpenAiService,
    private readonly financialInsights: FinancialInsightsService,
  ) {}

  @Post('insights/ai-summary')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('ai.insights')
  async generateInsightSummary(
    @Param('businessId') businessId: string,
    @Req() req: AuthenticatedRequest,
    @Body() dto: InsightSummaryDto,
  ) {
    await this.assertBranchAccess(req.user.userId, businessId, dto.branchId);
    const [summary, products] = await Promise.all([
      this.salesData.getSalesSummary(businessId, dto.branchId, 30),
      this.salesData.getTopSellingProducts(businessId, dto.branchId, 30, 5),
    ]);
    const text = await this.openAi.explainRetailSummary({
      period: { start: summary.startDate, end: summary.endDate },
      sales: summary.totalSales,
      revenue: summary.totalRevenue,
      currency: summary.currency,
      uniqueProducts: summary.uniqueProducts,
      topProducts: products.map(({ productName, quantity, revenue }) => ({
        productName,
        quantity,
        revenue,
      })),
    });
    return { text, generatedAt: new Date().toISOString() };
  }

  /**
   * Throws unless the caller may access the given branch within the
   * business. Owners may access any active branch; managers and cashiers
   * must hold an explicit branch assignment.
   */
  private async assertBranchAccess(
    userId: string,
    businessId: string,
    branchId: string,
  ): Promise<void> {
    const branches = await this.membership.getAccessibleBranches(userId, businessId);
    const allowed = branches.some((b) => b.id === branchId);
    if (!allowed) {
      this.logger.warn(
        `User ${userId} denied AI access to branch ${branchId} in business ${businessId}`,
      );
      throw new ForbiddenException('You do not have access to this branch');
    }
  }

  /**
   * AI financial insights — profitability, expense, branch and cash-flow
   * observations with practical recommendations. Advisory only: it never
   * mutates prices, stock, payments or any business record. Uses the same
   * authorized aggregates as the finance reports; falls back to a
   * deterministic rule engine when OpenAI is not configured.
   */
  @Post('financial-insights')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('ai.insights')
  async getFinancialInsights(
    @Param('businessId') businessId: string,
    @Req() req: AuthenticatedRequest,
    @Body() dto: FinancialInsightsRequestDto,
  ) {
    if (dto.branchId) {
      await this.assertBranchAccess(req.user.userId, businessId, dto.branchId);
    }
    return this.financialInsights.generate(req.user.userId, businessId, dto);
  }

  /**
   * Get AI overview and summary for the business.
   */
  @Get('overview')
  @RequirePermissions('ai.insights')
  async getOverview(
    @Param('businessId') businessId: string,
    @Req() req: AuthenticatedRequest,
    @Query('branchId') branchId?: string,
  ) {
    this.logger.log(`AI overview requested: business=${businessId}, branch=${branchId}`);

    if (branchId) {
      await this.assertBranchAccess(req.user.userId, businessId, branchId);
    }

    const summary = await this.salesData.getSalesSummary(businessId, branchId, 30);

    const topProducts = await this.salesData.getTopSellingProducts(businessId, branchId, 30, 10);

    return {
      generatedAt: new Date().toISOString(),
      businessId,
      branchId: branchId || null,
      salesSummary: summary,
      topProducts,
      forecastingEnabled: true,
      dataQuality: {
        hasSufficientHistory: summary.totalSales > 0,
        daysOfData: 30,
        uniqueProducts: summary.uniqueProducts,
      },
    };
  }

  /**
   * Generate demand forecasts for products.
   * Can forecast a single product or batch forecast for a branch.
   */
  @Post('forecasts')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('ai.insights')
  async generateForecasts(
    @Param('businessId') businessId: string,
    @Req() req: AuthenticatedRequest,
    @Body() dto: GenerateForecastDto,
  ) {
    this.logger.log(
      `Forecast generation: business=${businessId}, ` +
        `product=${dto.productId}, branch=${dto.branchId}`,
    );

    if (!dto.branchId) {
      throw new BadRequestException('branchId is required');
    }

    await this.assertBranchAccess(req.user.userId, businessId, dto.branchId);

    // Single product forecast
    if (dto.productId) {
      const forecast = await this.forecastService.forecastProductDemand(
        businessId,
        dto.productId,
        dto.variantId || null,
        dto.branchId,
        dto.horizonDays,
      );

      return {
        type: 'single',
        forecast,
        generatedAt: new Date().toISOString(),
      };
    }

    // Branch batch forecast
    const forecasts = await this.forecastService.forecastBranchProducts(
      businessId,
      dto.branchId,
      dto.horizonDays,
      50,
    );

    return {
      type: 'batch',
      forecasts,
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * Get forecasts for a branch. Forecasts are generated on demand;
   * persistence is not yet implemented.
   */
  @Get('forecasts')
  @RequirePermissions('ai.insights')
  async getForecasts(
    @Param('businessId') businessId: string,
    @Req() req: AuthenticatedRequest,
    @Query() query: GetForecastsQueryDto,
  ) {
    this.logger.log(`Forecasts list: business=${businessId}, branch=${query.branchId}`);

    if (!query.branchId) {
      return {
        forecasts: [],
        message: 'Specify branchId to generate forecasts',
      };
    }

    await this.assertBranchAccess(req.user.userId, businessId, query.branchId);

    const forecasts = await this.forecastService.forecastBranchProducts(
      businessId,
      query.branchId,
      14,
      query.limit || 50,
    );

    return {
      forecasts,
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * Get top-selling products with sales trends.
   */
  @Get('insights/top-products')
  @RequirePermissions('ai.insights')
  async getTopProducts(
    @Param('businessId') businessId: string,
    @Req() req: AuthenticatedRequest,
    @Query('branchId') branchId?: string,
    @Query('days') days?: number,
    @Query('limit') limit?: number,
  ) {
    if (branchId) {
      await this.assertBranchAccess(req.user.userId, businessId, branchId);
    }

    const topProducts = await this.salesData.getTopSellingProducts(
      businessId,
      branchId,
      days || 30,
      limit || 20,
    );

    return {
      products: topProducts,
      period: {
        days: days || 30,
        endDate: new Date().toISOString().slice(0, 10),
      },
    };
  }

  /**
   * Get sales summary statistics.
   */
  @Get('insights/sales-summary')
  @RequirePermissions('ai.insights')
  async getSalesSummary(
    @Param('businessId') businessId: string,
    @Req() req: AuthenticatedRequest,
    @Query('branchId') branchId?: string,
    @Query('days') days?: number,
  ) {
    if (branchId) {
      await this.assertBranchAccess(req.user.userId, businessId, branchId);
    }

    const summary = await this.salesData.getSalesSummary(businessId, branchId, days || 30);

    return summary;
  }
}
