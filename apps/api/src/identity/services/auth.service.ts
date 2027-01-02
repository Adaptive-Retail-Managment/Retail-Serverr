import { userName } from '../../common/user-name';
import {
  Injectable,
  Logger,
  UnauthorizedException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service';
import { PasswordService } from './password.service';
import { JwtService } from './jwt.service';
import { SessionService } from './session.service';
import { EmailService } from '../../email/email.service';
import { TokenService } from '../../email/token.service';
import { SetupInvitationDto } from '../../email/dto/accept-invitation.dto';
import { LoginDto } from '../dto/login.dto';
import { RegisterDto } from '../dto/register.dto';
import { UpdateProfileDto } from '../dto/update-profile.dto';
import { ChangePasswordDto } from '../dto/change-password.dto';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly password: PasswordService,
    private readonly jwt: JwtService,
    private readonly session: SessionService,
    private readonly email: EmailService,
    private readonly token: TokenService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Public availability check used on registration blur events.
   * Returns only booleans — never user profile data.
   */
  async checkAvailability(params: {
    email?: string;
    phone?: string;
  }): Promise<{ emailTaken: boolean; phoneTaken: boolean }> {
    const email = params.email?.trim().toLowerCase();
    const phone = params.phone?.trim().replace(/\s+/g, '');

    const [existingEmail, existingPhone] = await Promise.all([
      email
        ? this.prisma.user.findFirst({
            where: { email: { equals: email, mode: 'insensitive' } },
            select: { id: true },
          })
        : null,
      phone ? this.prisma.user.findUnique({ where: { phone }, select: { id: true } }) : null,
    ]);

    return {
      emailTaken: Boolean(existingEmail),
      phoneTaken: Boolean(existingPhone),
    };
  }

  /**
   * Register a new user
   * Returns user data without sensitive information
   */
  async register(dto: RegisterDto): Promise<{
    user: { id: string; email: string; phone: string | null; fullName: string; status: string };
  }> {
    // Check for existing email
    const existingEmail = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (existingEmail) {
      throw new ConflictException('Email already registered');
    }

    // Check for existing phone if provided
    if (dto.phone) {
      const existingPhone = await this.prisma.user.findUnique({
        where: { phone: dto.phone },
      });

      if (existingPhone) {
        throw new ConflictException('Phone number already registered');
      }
    }

    // Hash password
    const passwordHash = await this.password.hash(dto.password);

    // Create user and credential in a transaction
    const user = await this.prisma.$transaction(async (tx) => {
      const newUser = await tx.user.create({
        data: {
          email: dto.email,
          phone: dto.phone,
          firstName: dto.firstName.trim(),
          lastName: dto.lastName.trim(),
          status: 'ACTIVE',
          credential: {
            create: {
              passwordHash,
              algorithm: 'argon2id',
              pepperVersion: 1,
            },
          },
        },
      });

      return newUser;
    });

    this.logger.log(`User registered: ${user.email}`);

    // Send verification email
    try {
      await this.sendEmailVerification(user.id);
    } catch (error) {
      this.logger.error('Failed to send verification email after registration', error);
      // Don't fail registration if email fails
    }

    return {
      user: {
        id: user.id,
        email: user.email,
        phone: user.phone,
        fullName: userName(user),
        status: user.status,
      },
    };
  }

  /**
   * Public invite acceptance — creates the user account from the emailed
   * invitation token plus a chosen password, then accepts the invitation
   * (membership + employee linking + branch assignments) in one step.
   * The display name comes from the linked employee record; `fullName` is
   * only a fallback for invites without one. No session is created — the
   * invitee signs in afterwards.
   */
  async setupInvitationAccount(dto: SetupInvitationDto): Promise<{
    email: string;
    businessName: string;
    roleName: string;
    employeeName?: string;
    employeeCode?: string;
  }> {
    const info = await this.email.validateInvitation(dto.token);

    const existingUser = await this.prisma.user.findUnique({
      where: { email: info.email },
      select: { id: true },
    });
    if (existingUser) {
      throw new ConflictException('An account already exists for this email — please log in');
    }

    const employee = await this.prisma.employee.findFirst({
      where: {
        businessId: info.businessId,
        email: { equals: info.email, mode: 'insensitive' },
      },
      select: { fullName: true, employeeCode: true },
    });

    const displayName =
      employee?.fullName ??
      (dto.fullName?.trim() ? dto.fullName.trim() : (info.email.split('@')[0] ?? info.email));
    const [firstName, ...rest] = displayName.split(/\s+/).filter(Boolean);
    const passwordHash = await this.password.hash(dto.password);

    const user = await this.prisma.user.create({
      data: {
        email: info.email,
        firstName: (firstName || displayName).slice(0, 100),
        lastName: rest.join(' ').slice(0, 100),
        status: 'ACTIVE',
        // The invite email itself proves mailbox ownership.
        emailVerifiedAt: new Date(),
        credential: {
          create: {
            passwordHash,
            algorithm: 'argon2id',
            pepperVersion: 1,
          },
        },
      },
    });

    await this.email.acceptInvitation(dto.token, user.id);

    this.logger.log(`Invitation account created: ${user.email} -> business ${info.businessId}`);

    return {
      email: info.email,
      businessName: info.businessName,
      roleName: info.roleName,
      employeeName: employee?.fullName,
      employeeCode: employee?.employeeCode,
    };
  }

  /**
   * Get current user profile
   * userId is extracted from JWT, not from client input
   */
  /** UI locales the platform supports (mirrors the web client's registry). */
  static readonly SUPPORTED_LOCALES = ['en', 'am'] as const;

  async getCurrentUser(userId: string): Promise<{
    id: string;
    email: string;
    phone: string | null;
    fullName: string;
    status: string;
    preferredLocale: string;
    platformRole: string | null;
    emailVerifiedAt: Date | null;
    lastLoginAt: Date | null;
    createdAt: Date;
  }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        phone: true,
        firstName: true,
        lastName: true,
        status: true,
        preferredLocale: true,
        platformRole: { select: { code: true, businessId: true, isSystem: true } },
        emailVerifiedAt: true,
        lastLoginAt: true,
        createdAt: true,
      },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    // Only platform-level system roles are reported; a stray business-scoped
    // role reference must never surface as a platform privilege.
    const platformRole =
      user.platformRole && user.platformRole.businessId === null && user.platformRole.isSystem
        ? user.platformRole.code
        : null;

    return { ...user, fullName: userName(user), platformRole };
  }

  /**
   * Persist the signed-in user's interface language. Per-user (not per
   * business) so the preference follows the account across devices and
   * never leaks to other members of the same business.
   */
  async updatePreferredLocale(
    userId: string,
    locale: string,
  ): Promise<{ id: string; preferredLocale: string }> {
    if (!(AuthService.SUPPORTED_LOCALES as readonly string[]).includes(locale)) {
      throw new BadRequestException(`Unsupported locale: ${locale}`);
    }
    return this.prisma.user.update({
      where: { id: userId },
      data: { preferredLocale: locale },
      select: { id: true, preferredLocale: true },
    });
  }

  /**
   * Update user profile information (name, phone)
   * Phone must be unique across all users
   */
  async updateProfile(
    userId: string,
    dto: UpdateProfileDto,
  ): Promise<{
    id: string;
    email: string;
    phone: string | null;
    fullName: string;
  }> {
    // Check for duplicate phone if phone is being updated
    if (dto.phone) {
      const existingPhone = await this.prisma.user.findFirst({
        where: {
          phone: dto.phone,
          id: { not: userId },
        },
      });
      if (existingPhone) {
        throw new ConflictException('Phone number is already in use by another account');
      }
    }

    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(dto.firstName && { firstName: dto.firstName.trim() }),
        ...(dto.lastName && { lastName: dto.lastName.trim() }),
        ...(dto.phone !== undefined && { phone: dto.phone || null }),
      },
      select: {
        id: true,
        email: true,
        phone: true,
        firstName: true,
        lastName: true,
      },
    });

    this.logger.log(`Profile updated for user: ${user.email}`);

    return {
      id: user.id,
      email: user.email,
      phone: user.phone,
      fullName: userName(user),
    };
  }

  /**
   * Change user password with current password verification
   */
  async changePassword(userId: string, dto: ChangePasswordDto): Promise<void> {
    // Verify new password matches confirmation
    if (dto.newPassword !== dto.confirmPassword) {
      throw new BadRequestException('New password and confirmation do not match');
    }

    // Get user with credential
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { credential: true },
    });

    if (!user || !user.credential) {
      throw new BadRequestException('User account not found or has no password set');
    }

    // Verify current password
    const isValid = await this.password.verify(user.credential.passwordHash, dto.currentPassword);
    if (!isValid) {
      throw new BadRequestException('Current password is incorrect');
    }

    // Hash new password
    const newPasswordHash = await this.password.hash(dto.newPassword);

    // Update credential
    await this.prisma.userCredential.update({
      where: { userId },
      data: {
        passwordHash: newPasswordHash,
        algorithm: 'argon2id',
        pepperVersion: 1,
      },
    });

    this.logger.log(`Password changed for user: ${user.email}`);

    // Optionally: revoke other sessions for security
    // This depends on whether session revocation is implemented
  }

  /**
   * Login a user with email and password
   * Returns access token and refresh token
   */
  async login(dto: LoginDto): Promise<{
    accessToken: string;
    expiresIn: number;
    refreshToken: string;
    user: { id: string; email: string; fullName: string; preferredLocale: string };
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

    // The controller moves the refresh token into an httpOnly cookie and
    // strips it from the response body — it is never exposed to page script.

    return {
      accessToken,
      expiresIn: this.jwt.getAccessTokenTtlSeconds(),
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        fullName: userName(user),
        preferredLocale: user.preferredLocale,
      },
    };
  }

  /**
   * Refresh access token using refresh token
   */
  async refresh(
    refreshToken: string,
  ): Promise<{ accessToken: string; expiresIn: number; refreshToken: string }> {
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
      expiresIn: this.jwt.getAccessTokenTtlSeconds(),
      refreshToken: rotation.newRefreshToken,
    };
  }

  /**
   * Logout a user by revoking the specific session identified by the refresh
   * token. The userId from the JWT is cross-checked against the session so a
   * user cannot revoke another user's session by presenting an arbitrary token.
   */
  async logoutSession(userId: string, refreshToken: string): Promise<void> {
    const result = await this.session.validateSession(refreshToken);

    if (!result) {
      // Token invalid, expired, or already revoked — treat as a no-op.
      // We deliberately do not throw here: a client that presents a stale
      // token on logout is effectively already logged out.
      return;
    }

    if (result.session.userId !== userId) {
      // The token belongs to a different user. Silently ignore — do not
      // confirm the token's validity to the caller.
      return;
    }

    await this.session.revokeSession(result.session.id);
    this.logger.log(`Session revoked for user ${userId}`);
  }

  /**
   * Logout from all devices — revoke every active session for this user.
   */
  async logoutAll(userId: string): Promise<void> {
    await this.session.revokeAllUserSessions(userId);
    this.logger.log(`All sessions revoked for user ${userId}`);
  }

  /**
   * Send email verification with 6-digit code
   */
  async sendEmailVerification(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, firstName: true, lastName: true, emailVerifiedAt: true },
    });

    if (!user) {
      throw new BadRequestException('User not found');
    }

    if (user.emailVerifiedAt) {
      throw new BadRequestException('Email already verified');
    }

    // Invalidate any existing pending codes
    await this.token.invalidateEmailVerificationCodes(userId);

    // Generate new 6-digit code
    const code = await this.token.createEmailVerificationCode(userId);

    // Send verification email with code
    await this.email.sendVerificationCodeEmail(user.email, userName(user), code);
    this.logger.log(`Verification code sent to ${user.email}`);
  }

  /**
   * Verify email with 6-digit code
   */
  async verifyEmail(code: string): Promise<{ success: boolean; message: string }> {
    const userId = await this.token.verifyEmailVerificationCode(code);

    if (!userId) {
      return { success: false, message: 'Invalid or expired verification code' };
    }

    // Mark email as verified
    await this.prisma.user.update({
      where: { id: userId },
      data: { emailVerifiedAt: new Date() },
    });

    this.logger.log(`Email verified for user ${userId}`);

    // Send welcome email
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, firstName: true, lastName: true },
    });

    if (user) {
      const appBaseUrl = this.config.get<string>('APP_BASE_URL');
      const loginUrl = `${appBaseUrl}/login`;
      await this.email.sendWelcomeEmail(user.email, userName(user), loginUrl);
    }

    return { success: true, message: 'Email verified successfully' };
  }

  /**
   * Resend email verification
   */
  async resendVerificationEmail(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, firstName: true, lastName: true, emailVerifiedAt: true },
    });

    // Generic response to prevent email enumeration
    if (!user) {
      this.logger.warn(`Resend verification requested for non-existent email: ${email}`);
      return;
    }

    if (user.emailVerifiedAt) {
      this.logger.warn(`Resend verification requested for already verified email: ${email}`);
      return;
    }

    await this.sendEmailVerification(user.id);
  }

  /**
   * Request password reset
   */
  async forgotPassword(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, firstName: true, lastName: true },
    });

    // Generic response to prevent email enumeration
    if (!user) {
      this.logger.warn(`Password reset requested for non-existent email: ${email}`);
      return;
    }

    // Invalidate any existing pending tokens
    await this.token.invalidatePasswordResetTokens(user.id);

    // Generate new token
    const token = await this.token.createPasswordResetToken(user.id);

    // Send password reset email
    const appBaseUrl = this.config.get<string>('APP_BASE_URL');
    const resetUrl = `${appBaseUrl}/reset-password?token=${token}`;

    await this.email.sendPasswordResetEmail(user.email, userName(user), resetUrl);
    this.logger.log(`Password reset email sent to ${user.email}`);
  }

  /**
   * Reset password with token
   */
  async resetPassword(
    token: string,
    newPassword: string,
  ): Promise<{ success: boolean; message: string }> {
    const userId = await this.token.verifyPasswordResetToken(token);

    if (!userId) {
      return { success: false, message: 'Invalid or expired reset token' };
    }

    // Hash new password
    const passwordHash = await this.password.hash(newPassword);

    // Update password
    await this.prisma.userCredential.update({
      where: { userId },
      data: {
        passwordHash,
        changedAt: new Date(),
      },
    });

    // Revoke all sessions for security
    await this.session.revokeAllUserSessions(userId);

    this.logger.log(`Password reset for user ${userId}`);
    return { success: true, message: 'Password reset successfully' };
  }
}
