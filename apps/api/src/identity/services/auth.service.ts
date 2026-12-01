import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { PasswordService } from './password.service';
import { JwtService } from './jwt.service';
import { SessionService } from './session.service';
import { LoginDto } from '../dto/login.dto';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly password: PasswordService,
    private readonly jwt: JwtService,
    private readonly session: SessionService,
  ) {}

  /**
   * Login a user with email and password
   * Returns access token and refresh token
   */
  async login(
    dto: LoginDto,
  ): Promise<{
    accessToken: string;
    refreshToken: string;
    user: { id: string; email: string; fullName: string };
  }> {
    // Find user by email
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      include: { credential: true },
    });

    if (!user) {
      // Generic error to prevent email enumeration
      throw new UnauthorizedException('Invalid credentials');
    }

    // Check user status
    if (user.status !== 'ACTIVE') {
      throw new UnauthorizedException('Account is not active');
    }

    // Verify password
    if (!user.credential) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const isValid = await this.password.verify(user.credential.passwordHash, dto.password);
    if (!isValid) {
      throw new UnauthorizedException('Invalid credentials');
    }

    // Generate access token
    const accessToken = await this.jwt.generateAccessToken(user.id);

    // Create session and generate refresh token
    const { refreshToken } = await this.session.createSession(user.id);

    // Update last login
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    this.logger.log(`User logged in: ${user.email}`);

    // Return refresh token (hash is stored in DB, we return the raw token)
    // Note: In production, the refresh token should be set as an httpOnly cookie
    // For now, we return the raw token in the response body

    return {
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
      },
    };
  }

  /**
   * Refresh access token using refresh token
   */
  async refresh(refreshToken: string): Promise<{ accessToken: string; refreshToken: string }> {
    const result = await this.session.validateSession(refreshToken);
    if (!result) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    // Rotate refresh token
    const rotation = await this.session.rotateRefreshToken(refreshToken);
    if (!rotation) {
      throw new UnauthorizedException('Token reuse detected - please login again');
    }

    // Generate new access token
    const accessToken = await this.jwt.generateAccessToken(rotation.session.userId);

    return {
      accessToken,
      refreshToken: rotation.newRefreshToken,
    };
  }

  /**
   * Logout a user (revoke specific session)
   */
  async logout(sessionId: string): Promise<void> {
    await this.session.revokeSession(sessionId);
  }

  /**
   * Logout from all devices (revoke session family)
   */
  async logoutAll(familyId: string): Promise<void> {
    await this.session.revokeFamily(familyId);
  }
}
