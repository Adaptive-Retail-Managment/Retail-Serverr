import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EmailService } from './email.service';
import { TokenService } from './token.service';
import { DatabaseModule } from '../database/prisma.module';

@Module({
  imports: [ConfigModule, DatabaseModule],
  providers: [EmailService, TokenService],
  exports: [EmailService, TokenService],
})
export class EmailModule {}
