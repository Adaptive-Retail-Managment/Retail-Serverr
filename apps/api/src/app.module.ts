import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { validateEnv } from './config/env.validation';
import { RequestCorrelationMiddleware } from './common/middleware/request-correlation.middleware';
import { OriginGuard } from './common/guards/origin.guard';
import { DatabaseModule } from './database/prisma.module';
import { HealthModule } from './health/health.module';
import { IdentityModule } from './identity/identity.module';
import { BusinessModule } from './business/business.module';
import { EmployeesModule } from './employees/employees.module';
import { ProductsModule } from './products/products.module';
import { ProductImportModule } from './products/import/product-import.module';
import { ReportsModule } from './reports/reports.module';
import { InventoryModule } from './inventory/inventory.module';
import { SalesModule } from './sales/sales.module';
import { PurchasingModule } from './purchasing/purchasing.module';
import { AiModule } from './ai/ai.module';
import { PlatformModule } from './platform/platform.module';
import { PaymentsModule } from './payments/payments.module';
import { EntitlementsModule } from './entitlements/entitlements.module';
import { EmailModule } from './email/email.module';
import { FinanceModule } from './finance/finance.module';
import { PlatformInitModule } from './platform-init/platform-init.module';
import { NotificationPreferencesModule } from './notifications/notifications.module';
import { BranchesModule } from './branches/branches.module';
import { JwtAuthGuard } from './identity/guards/jwt-auth.guard';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      // Runs from apps/api in development; the root .env is the single source.
      envFilePath: ['.env', '../../.env'],
      validate: validateEnv,
    }),
    // Global baseline rate limit: 100 requests/minute per IP. Auth endpoints
    // tighten this further with @Throttle overrides in AuthController.
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: 60_000, limit: 100 }],
    }),
    DatabaseModule,
    HealthModule,
    IdentityModule,
    BusinessModule,
    EmployeesModule,
    ProductsModule,
    ProductImportModule,
    ReportsModule,
    InventoryModule,
    SalesModule,
    PurchasingModule,
    AiModule,
    PlatformModule,
    PaymentsModule,
    EntitlementsModule,
    EmailModule,
    FinanceModule,
    PlatformInitModule,
    NotificationPreferencesModule,
    BranchesModule,
  ],
  providers: [
    // Global JWT guard — protects every route unless decorated with @Public().
    // Using APP_GUARD ensures NestJS DI wires the guard with the Reflector and
    // the Passport strategy registered by IdentityModule.
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    // CSRF defense-in-depth: rejects state-changing requests whose Origin
    // header is present and not in the CORS allowlist.
    {
      provide: APP_GUARD,
      useClass: OriginGuard,
    },
    // Rate limiting: @Throttle decorators (auth login/register/refresh,
    // email verification, business onboarding) are only enforced when the
    // ThrottlerGuard runs globally — registering it here activates every
    // per-route override plus the 100 req/min baseline above.
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestCorrelationMiddleware).forRoutes('{*path}');
  }
}
