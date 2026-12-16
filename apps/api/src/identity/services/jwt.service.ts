import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService as NestJwtService } from '@nestjs/jwt';
import { createHash, randomUUID } from 'node:crypto';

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

  /** Access-token lifetime in seconds (JWT_ACCESS_EXPIRY, default 900). */
  getAccessTokenTtlSeconds(): number {
    return this.config.get<number>('JWT_ACCESS_EXPIRY', 900);
  }

  /**
   * Generate a refresh token
   * Refresh tokens are stored hashed in the database
   */
  async generateRefreshToken(): Promise<string> {
    try {
      return await this.jwtService.signAsync(
        // jti guarantees uniqueness: an empty payload would produce identical
        // tokens (and identical refreshHash values) for sessions created in
        // the same second, violating the refreshHash unique constraint.
        { jti: randomUUID() },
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
   * Hash a refresh token for database storage/lookup.
   *
   * MUST be deterministic: the same token has to produce the same hash at
   * store time (createSession) and lookup time (validateSession /
   * rotateRefreshToken). argon2 is intentionally NOT used here — its random
   * salt would make every lookup miss. Refresh tokens are high-entropy
   * JWTs, so a plain SHA-256 is the correct primitive (argon2 remains in
   * use for password hashing only).
   */
  async hashRefreshToken(token: string): Promise<string> {
    return createHash('sha256').update(token, 'utf8').digest('hex');
  }
}
