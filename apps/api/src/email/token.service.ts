import { Injectable, Logger } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../database/prisma.service';

const VERIFICATION_CODE_TTL_MINUTES = 15;
/** Password-reset links live for 15 minutes — same window as verification codes. */
export const PASSWORD_RESET_TOKEN_TTL_MINUTES = 15;

@Injectable()
export class TokenService {
  private readonly logger = new Logger(TokenService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Generate a 6-digit verification code
   */
  generateVerificationCode(): string {
    // Generate a 6-digit code (100000 to 999999)
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    return code;
  }

  /**
   * Generate a secure random token and return both the raw token and its hash
   * The raw token is for delivery (email), the hash is for database storage
   */
  generateTokenPair(): { token: string; tokenHash: string } {
    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    return { token, tokenHash };
  }

  /**
   * Hash a token for database comparison
   */
  hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /**
   * Create an email verification code for a user
   * Returns the 6-digit code for email delivery
   */
  async createEmailVerificationCode(userId: string): Promise<string> {
    const code = this.generateVerificationCode();
    const codeHash = this.hashToken(code);
    const expiresAt = new Date(Date.now() + VERIFICATION_CODE_TTL_MINUTES * 60 * 1000);

    await this.prisma.emailVerificationToken.create({
      data: {
        userId,
        tokenHash: codeHash,
        expiresAt,
      },
    });

    this.logger.log(`Email verification code created for user ${userId}`);
    return code;
  }

  /**
   * Verify an email verification code
   * Returns the user ID if valid, null otherwise
   */
  async verifyEmailVerificationCode(code: string): Promise<string | null> {
    const codeHash = this.hashToken(code);

    const record = await this.prisma.emailVerificationToken.findUnique({
      where: { tokenHash: codeHash },
    });

    if (!record) {
      this.logger.warn('Invalid email verification code');
      return null;
    }

    if (record.consumedAt) {
      this.logger.warn('Email verification code already used');
      return null;
    }

    if (record.expiresAt < new Date()) {
      this.logger.warn('Email verification code expired');
      return null;
    }

    // Mark token as consumed (one-time use)
    await this.prisma.emailVerificationToken.update({
      where: { id: record.id },
      data: { consumedAt: new Date() },
    });

    this.logger.log(`Email verification code consumed for user ${record.userId}`);
    return record.userId;
  }

  /**
   * Create a password reset token for a user
   * Returns the raw token for email delivery
   */
  async createPasswordResetToken(userId: string): Promise<string> {
    const { token, tokenHash } = this.generateTokenPair();
    const expiresAt = new Date(Date.now() + PASSWORD_RESET_TOKEN_TTL_MINUTES * 60 * 1000);

    await this.prisma.passwordResetToken.create({
      data: {
        userId,
        tokenHash,
        expiresAt,
      },
    });

    this.logger.log(`Password reset token created for user ${userId}`);
    return token;
  }

  /**
   * Verify a password reset token
   * Returns the user ID if valid, null otherwise
   */
  async verifyPasswordResetToken(token: string): Promise<string | null> {
    const tokenHash = this.hashToken(token);

    const record = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
    });

    if (!record) {
      this.logger.warn('Invalid password reset token');
      return null;
    }

    if (record.consumedAt) {
      this.logger.warn('Password reset token already used');
      return null;
    }

    if (record.expiresAt < new Date()) {
      this.logger.warn('Password reset token expired');
      return null;
    }

    // Mark token as consumed (one-time use)
    await this.prisma.passwordResetToken.update({
      where: { id: record.id },
      data: { consumedAt: new Date() },
    });

    this.logger.log(`Password reset token consumed for user ${record.userId}`);
    return record.userId;
  }

  /**
   * Invalidate all pending verification codes for a user
   * Used when resending a new verification code
   */
  async invalidateEmailVerificationCodes(userId: string): Promise<void> {
    await this.prisma.emailVerificationToken.updateMany({
      where: {
        userId,
        consumedAt: null,
      },
      data: {
        consumedAt: new Date(),
      },
    });

    this.logger.log(`Invalidated pending verification codes for user ${userId}`);
  }

  /**
   * Invalidate all pending password reset tokens for a user
   * Used when creating a new reset token
   */
  async invalidatePasswordResetTokens(userId: string): Promise<void> {
    await this.prisma.passwordResetToken.updateMany({
      where: {
        userId,
        consumedAt: null,
      },
      data: {
        consumedAt: new Date(),
      },
    });

    this.logger.log(`Invalidated pending password reset tokens for user ${userId}`);
  }
}
