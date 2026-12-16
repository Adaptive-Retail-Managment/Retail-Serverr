import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { JwtService } from './jwt.service';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class SessionService {
  private readonly logger = new Logger(SessionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  /**
   * Create a new session for a user
   * Returns the session family ID, refresh token hash, and raw refresh token
   */
  async createSession(
    userId: string,
  ): Promise<{ familyId: string; refreshHash: string; refreshToken: string }> {
    const familyId = randomUUID();
    const refreshToken = await this.jwt.generateRefreshToken();
    const refreshHash = await this.jwt.hashRefreshToken(refreshToken);
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7); // 7 days

    try {
      await this.prisma.userSession.create({
        data: {
          userId,
          familyId,
          refreshHash,
          expiresAt,
        },
      });

      return { familyId, refreshHash, refreshToken };
    } catch (error) {
      this.logger.error('Failed to create session', error);
      throw new Error('Session creation failed');
    }
  }

  /**
   * Validate a refresh token and return the session
   */
  async validateSession(refreshToken: string): Promise<{
    session: { id: string; userId: string; familyId: string };
    refreshToken: string;
  } | null> {
    const isValid = await this.jwt.verifyRefreshToken(refreshToken);
    if (!isValid) {
      return null;
    }

    const refreshHash = await this.jwt.hashRefreshToken(refreshToken);

    const session = await this.prisma.userSession.findFirst({
      where: {
        refreshHash,
        revokedAt: null,
        expiresAt: { gte: new Date() },
      },
    });

    if (!session) {
      return null;
    }

    return {
      session: {
        id: session.id,
        userId: session.userId,
        familyId: session.familyId,
      },
      refreshToken,
    };
  }

  /**
   * Rotate a refresh token (create new, revoke old)
   * Implements reuse detection: if reuse detected, revoke entire family
   */
  async rotateRefreshToken(oldRefreshToken: string): Promise<{
    newRefreshToken: string;
    session: { id: string; userId: string; familyId: string };
  } | null> {
    const oldHash = await this.jwt.hashRefreshToken(oldRefreshToken);
    const session = await this.prisma.userSession.findFirst({
      where: { refreshHash: oldHash },
    });

    if (!session) {
      // Token not found - possible reuse, but we can't identify the family
      // This is a limitation of the current design
      return null;
    }

    // Check if token was already revoked (reuse detection)
    if (session.revokedAt) {
      // Reuse detected - revoke entire family
      await this.revokeFamily(session.familyId);
      return null;
    }

    // Revoke old token
    await this.prisma.userSession.update({
      where: { id: session.id },
      data: { revokedAt: new Date() },
    });

    // Create new token in same family
    const newRefreshToken = await this.jwt.generateRefreshToken();
    const newRefreshHash = await this.jwt.hashRefreshToken(newRefreshToken);
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    const newSession = await this.prisma.userSession.create({
      data: {
        userId: session.userId,
        familyId: session.familyId,
        refreshHash: newRefreshHash,
        expiresAt,
      },
    });

    return {
      newRefreshToken,
      session: {
        id: newSession.id,
        userId: newSession.userId,
        familyId: newSession.familyId,
      },
    };
  }

  /**
   * Revoke a specific session
   */
  async revokeSession(sessionId: string): Promise<void> {
    await this.prisma.userSession.update({
      where: { id: sessionId },
      data: { revokedAt: new Date() },
    });
  }

  /**
   * Revoke all sessions in a family (logout from all devices)
   */
  async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.userSession.updateMany({
      where: { familyId },
      data: { revokedAt: new Date() },
    });
  }

  /**
   * Revoke all sessions for a user
   */
  async revokeAllUserSessions(userId: string): Promise<void> {
    await this.prisma.userSession.updateMany({
      where: { userId },
      data: { revokedAt: new Date() },
    });
  }

  /**
   * Clean up expired sessions (run periodically)
   */
  async cleanupExpiredSessions(): Promise<number> {
    const result = await this.prisma.userSession.deleteMany({
      where: {
        expiresAt: { lt: new Date() },
      },
    });
    return result.count;
  }

  /**
   * Create a session within a transaction (for onboarding)
   * This is used when creating a user and need to create their initial session atomically
   */
  async createSessionInTransaction(
    tx: Omit<
      PrismaClient,
      '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'
    >,
    userId: string,
  ): Promise<{ familyId: string; refreshHash: string; refreshToken: string }> {
    const familyId = randomUUID();
    const refreshToken = await this.jwt.generateRefreshToken();
    const refreshHash = await this.jwt.hashRefreshToken(refreshToken);
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7); // 7 days

    await tx.userSession.create({
      data: {
        userId,
        familyId,
        refreshHash,
        expiresAt,
      },
    });

    return { familyId, refreshHash, refreshToken };
  }
}
