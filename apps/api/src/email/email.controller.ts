import { userName } from '../common/user-name';
import {
  Controller,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  Get,
  UseGuards,
  Logger,
  Req,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard, Public } from '../identity/guards/jwt-auth.guard';
import { EmailService } from './email.service';
import { TokenService } from './token.service';
import { PasswordService } from '../identity/services/password.service';
import { PrismaService } from '../database/prisma.service';
import { ConfigService } from '@nestjs/config';
import { VerifyEmailDto } from './dto/verify-email.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResendVerificationDto } from './dto/resend-verification.dto';
import { AcceptInvitationDto, ValidateInvitationDto } from './dto/accept-invitation.dto';

interface AuthenticatedRequest {
  user: { userId: string };
}

@ApiTags('email')
@Controller('v1/email')
export class EmailController {
  private readonly logger = new Logger(EmailController.name);

  constructor(
    private readonly emailService: EmailService,
    private readonly tokenService: TokenService,
    private readonly password: PasswordService,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Verify email address using 6-digit code
   */
  @Post('verify')
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify email address' })
  @ApiResponse({ status: 200, description: 'Email verified successfully' })
  @ApiResponse({ status: 400, description: 'Invalid or expired code' })
  async verifyEmail(@Body() dto: VerifyEmailDto) {
    const userId = await this.tokenService.verifyEmailVerificationCode(dto.code);

    if (!userId) {
      throw new Error('Invalid or expired verification code');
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
      const appBaseUrl = (this.config.get<string>('APP_BASE_URL') ?? '').replace(/\/+$/, '');
      const loginUrl = `${appBaseUrl}/login`;
      await this.emailService.sendWelcomeEmail(user.email, userName(user), loginUrl);
    }

    return { message: 'Email verified successfully' };
  }

  /**
   * Resend email verification
   */
  @Post('verify/resend')
  @Public()
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resend email verification' })
  @ApiResponse({ status: 200, description: 'Verification email sent' })
  @ApiResponse({ status: 404, description: 'User not found' })
  async resendVerification(@Body() dto: ResendVerificationDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (!user) {
      // Generic error to prevent email enumeration
      this.logger.warn(`Resend verification attempted for non-existent email: ${dto.email}`);
      return { message: 'If this email is registered, a verification code has been sent' };
    }

    if (user.emailVerifiedAt) {
      return { message: 'Email already verified' };
    }

    // Invalidate old codes
    await this.tokenService.invalidateEmailVerificationCodes(user.id);

    // Create new 6-digit code
    const code = await this.tokenService.createEmailVerificationCode(user.id);

    // Send email with code
    await this.emailService.sendVerificationCodeEmail(user.email, userName(user), code);

    this.logger.log(`Verification code resent to ${user.email}`);

    return { message: 'Verification code sent' };
  }

  /**
   * Request password reset
   */
  @Post('password/forgot')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request password reset' })
  @ApiResponse({ status: 200, description: 'Password reset email sent' })
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (!user) {
      // Generic error to prevent email enumeration
      this.logger.warn(`Password reset requested for non-existent email: ${dto.email}`);
      return { message: 'If this email is registered, a password reset link has been sent' };
    }

    // Invalidate old tokens
    await this.tokenService.invalidatePasswordResetTokens(user.id);

    // Create new token
    const token = await this.tokenService.createPasswordResetToken(user.id);

    // Send email
    const resetUrl = this.emailService.createPasswordResetUrl(token);

    await this.emailService.sendPasswordResetEmail(user.email, userName(user), resetUrl);

    this.logger.log(`Password reset email sent to ${user.email}`);

    return { message: 'Password reset email sent' };
  }

  /**
   * Reset password using token
   */
  @Post('password/reset')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset password' })
  @ApiResponse({ status: 200, description: 'Password reset successfully' })
  @ApiResponse({ status: 400, description: 'Invalid or expired token' })
  async resetPassword(@Body() dto: ResetPasswordDto) {
    const userId = await this.tokenService.verifyPasswordResetToken(dto.token);

    if (!userId) {
      throw new Error('Invalid or expired reset token');
    }

    // Hash new password
    const passwordHash = await this.password.hash(dto.newPassword);

    // Update password
    await this.prisma.userCredential.update({
      where: { userId },
      data: {
        passwordHash,
        changedAt: new Date(),
      },
    });

    // Revoke all sessions for security
    await this.prisma.userSession.updateMany({
      where: { userId },
      data: { revokedAt: new Date() },
    });

    this.logger.log(`Password reset for user ${userId}`);

    return { message: 'Password reset successfully' };
  }

  /**
   * Check email service status (authenticated)
   */
  @Get('status')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Check email service status' })
  @ApiResponse({ status: 200, description: 'Email service status' })
  async getStatus() {
    return {
      configured: this.emailService.isConfigured(),
      senderEmail: process.env.BREVO_SENDER_EMAIL || null,
      senderName: process.env.BREVO_SENDER_NAME || null,
    };
  }

  /**
   * Validate an invitation token (public)
   */
  @Post('invitations/validate')
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Validate invitation token' })
  @ApiResponse({ status: 200, description: 'Invitation is valid' })
  @ApiResponse({ status: 404, description: 'Invitation not found' })
  @ApiResponse({ status: 400, description: 'Invitation expired or already accepted' })
  async validateInvitation(@Body() dto: ValidateInvitationDto) {
    return this.emailService.validateInvitation(dto.token);
  }

  /**
   * Accept an invitation (requires authentication)
   */
  @Post('invitations/accept')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Accept an invitation' })
  @ApiResponse({ status: 200, description: 'Invitation accepted' })
  @ApiResponse({ status: 404, description: 'Invitation not found' })
  @ApiResponse({ status: 400, description: 'Invitation expired or email mismatch' })
  @ApiResponse({ status: 409, description: 'Already a member of this business' })
  async acceptInvitation(@Body() dto: AcceptInvitationDto, @Req() req: AuthenticatedRequest) {
    return this.emailService.acceptInvitation(dto.token, req.user.userId);
  }
}
