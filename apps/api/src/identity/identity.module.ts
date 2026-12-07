import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { PasswordService } from './services/password.service';
import { JwtService } from './services/jwt.service';
import { SessionService } from './services/session.service';
import { AuthService } from './services/auth.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { AuthController } from './auth.controller';

@Module({
  imports: [
    ConfigModule,
    PassportModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: async (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET'),
        signOptions: { expiresIn: `${config.get<number>('JWT_ACCESS_EXPIRY', 900)}s` },
      }),
      inject: [ConfigService],
    }),
  ],
  controllers: [AuthController],
  providers: [
    PrismaService,
    PasswordService,
    JwtService,
    SessionService,
    AuthService,
    JwtStrategy,
    JwtAuthGuard,
  ],
  exports: [PasswordService, JwtService, SessionService, AuthService, JwtAuthGuard],
})
export class IdentityModule {}
