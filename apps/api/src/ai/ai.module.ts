import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/prisma.module';
import { FinanceModule } from '../finance/finance.module';
import { MembershipService } from '../business/services/membership.service';
import { OpenAiService } from './services/openai.service';
import { ForecastService } from './services/forecast.service';
import { SalesDataService } from './services/sales-data.service';
import { FinancialInsightsService } from './services/financial-insights.service';
import { AiController } from './ai.controller';

/**
 * AI-powered retail intelligence module.
 *
 * Implemented:
 * - ForecastService: deterministic statistical demand forecasting
 * - SalesDataService: historical sales aggregation for forecasting
 * - OpenAiService: OpenAI API integration (explanations/assistant backend)
 *
 * NOT yet implemented (planned Phase 2B+):
 * - RetailIntelligenceService: business insights and recommendations
 * - AiAssistantService: conversational business assistant
 *   (must NOT be registered here until the services exist)
 *
 * Security:
 * - All endpoints require authentication
 * - Business isolation enforced
 * - Branch-scoped access for managers
 * - API keys never exposed to frontend
 */
@Module({
  imports: [DatabaseModule, FinanceModule],
  controllers: [AiController],
  providers: [
    MembershipService,
    OpenAiService,
    ForecastService,
    SalesDataService,
    FinancialInsightsService,
  ],
  exports: [ForecastService],
})
export class AiModule {}
