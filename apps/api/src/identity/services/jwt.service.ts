import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService as NestJwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';

@Injectable()
export class JwtService {
  private readonly logger = new Logger(JwtService.name);

  constructor(
    private readonly jwtService: NestJwtService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Generate a short-lived access token
   * Token contains only userId - no business or role claims (per architecture)
   */
  async generateAccessToken(userId: string): Promise<string> {
    try {
      const accessTokenExpiry = this.config.get<number>('JWT_ACCESS_EXPIRY', 900);
      return await this.jwtService.signAsync(
        { userId },
        {
          expiresIn: accessTokenExpiry,
        },
      );
    } catch (error) {
      this.logger.error('Failed to generate access token', error);
      throw new Error('Access token generation failed');
    }
  }

  /**
   * Generate a refresh token
   * Refresh tokens are stored hashed in the database
   */
  async generateRefreshToken(): Promise<string> {
    try {
      return await this.jwtService.signAsync(
        {},
        {
          expiresIn: '7d', // 7 days
        },
      );
    } catch (error) {
      this.logger.error('Failed to generate refresh token', error);
      throw new Error('Refresh token generation failed');
    }
  }

  /**
   * Verify an access token
   */
  async verifyAccessToken(token: string): Promise<{ userId: string }> {
    try {
      return await this.jwtService.verifyAsync<{ userId: string }>(token);
    } catch (error) {
      this.logger.error('Failed to verify access token', error);
      throw new Error('Invalid access token');
    }
  }

  /**
   * Verify a refresh token (returns true/false, doesn't throw)
   */
  async verifyRefreshToken(token: string): Promise<boolean> {
    try {
      await this.jwtService.verifyAsync(token);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Hash a refresh token for database storage
   */
  async hashRefreshToken(token: string): Promise<string> {
    return await argon2.hash(token, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 2,
      parallelism: 2,
    });
  }
}
