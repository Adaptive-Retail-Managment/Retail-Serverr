import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  // rawBody is required for webhook HMAC verification — Chapa signs the
  // exact request bytes, so the signature must be checked against the raw
  // payload, not a re-serialized JSON object.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  const config = app.get(ConfigService);
  const logger = new Logger('Bootstrap');

  app.use(helmet());
  const allowedOrigins = new Set(config.getOrThrow<string[]>('CORS_ORIGINS'));
  app.enableCors({
    // 'null' is the Origin sent by the packaged Electron renderer (file://)
    // and other non-web embedding contexts; it cannot be used by a remote
    // website to ride a victim's cookies because such requests would have
    // to originate from a null-origin context already.
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (!origin || origin === 'null' || allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
  });
  app.setGlobalPrefix('api', { exclude: ['health', 'ready'] });
  // Product-import validate/execute echo the whole sheet back as JSON —
  // the 100kb Express default would reject realistic files. 10mb comfortably
  // covers the 5MB upload cap plus JSON overhead; other routes are unaffected
  // in practice since their payloads are small.
  app.useBodyParser('json', { limit: '10mb' });
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.enableShutdownHooks();

  // Swagger documentation
  const isProduction = config.get('NODE_ENV') === 'production';
  if (!isProduction) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Adaptive Retail Intelligence Platform API')
      .setDescription('Backend API for the Adaptive Retail Intelligence Platform')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document);
    logger.log('Swagger documentation available at /api/docs');
  }

  const port = config.getOrThrow<number>('PORT');
  await app.listen(port);
  logger.log(`API listening on http://localhost:${port}`);
}

bootstrap().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  new Logger('Bootstrap').error(`API failed to start: ${message}`);
  process.exitCode = 1;
});
