import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from './config/env.validation';
import { RequestCorrelationMiddleware } from './common/middleware/request-correlation.middleware';
import { DatabaseModule } from './database/prisma.module';
import { HealthModule } from './health/health.module';
import { IdentityModule } from './identity/identity.module';
import { BusinessModule } from './business/business.module';
import { ProductsModule } from './products/products.module';
import { ReportsModule } from './reports/reports.module';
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
    DatabaseModule,
    HealthModule,
    IdentityModule,
    BusinessModule,
    ProductsModule,
    ReportsModule,
  ],
  providers: [
    // Global JWT guard — protects every route unless decorated with @Public().
    // Using APP_GUARD ensures NestJS DI wires the guard with the Reflector and
    // the Passport strategy registered by IdentityModule.
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestCorrelationMiddleware).forRoutes('{*path}');
  }
}
