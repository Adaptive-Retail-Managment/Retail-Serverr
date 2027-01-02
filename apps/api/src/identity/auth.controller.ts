import {
  Controller,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  UseGuards,
  Req,
  Res,
  Get,
  Patch,
  Query,
  BadRequestException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './services/auth.service';
import { LoginDto } from './dto/login.dto';
import { RefreshDto } from './dto/refresh.dto';
import { LogoutDto } from './dto/logout.dto';
import { RegisterDto } from './dto/register.dto';
import { UpdateLocaleDto } from './dto/update-locale.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { SetupInvitationDto } from '../email/dto/accept-invitation.dto';
import { VerifyEmailDto } from '../email/dto/verify-email.dto';
import { ForgotPasswordDto } from '../email/dto/forgot-password.dto';
import { ResetPasswordDto } from '../email/dto/reset-password.dto';
import { ResendVerificationDto } from '../email/dto/resend-verification.dto';
import { JwtAuthGuard, Public } from './guards/jwt-auth.guard';
import {
  clearRefreshCookie,
  readRefreshCookie,
  setRefreshCookie,
  type CookieBearingRequest,
  type CookieBearingResponse,
} from './auth-cookies';

interface AuthenticatedRequest {
  user: { userId: string };
}

@ApiTags('auth')
@Controller('v1/auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Get('availability')
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Check whether an email or phone number is already registered' })
  @ApiResponse({ status: 200, description: 'Availability flags returned' })
  async checkAvailability(
    @Query('email') email?: string,
    @Query('phone') phone?: string,
  ): Promise<{ emailTaken: boolean; phoneTaken: boolean }> {
    return this.authService.checkAvailability({ email, phone });
  }

  @Post('register')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Register a new user' })
  @ApiResponse({ status: 201, description: 'User registered successfully' })
  @ApiResponse({ status: 409, description: 'Email or phone already registered' })
  async register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Post('login')
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Login with email and password' })
  @ApiResponse({ status: 200, description: 'Login successful' })
  @ApiResponse({ status: 401, description: 'Invalid credentials' })
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: CookieBearingResponse) {
    const result = await this.authService.login(dto);
    // Web transport: httpOnly cookie only — the refresh token is never
    // returned in the response body (XSS-readable). Cookie attributes are
    // defined in auth-cookies.ts.
    setRefreshCookie(res, result.refreshToken);
    const { refreshToken: _rt, ...body } = result;
    return body;
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get current user profile' })
  @ApiResponse({ status: 200, description: 'User profile retrieved' })
  @ApiResponse({ status: 401, description: 'Missing or invalid token' })
  async getCurrentUser(@Req() req: AuthenticatedRequest) {
    return this.authService.getCurrentUser(req.user.userId);
  }

  @Patch('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update current user preferences (locale)' })
  @ApiResponse({ status: 200, description: 'Preference updated' })
  @ApiResponse({ status: 400, description: 'Unsupported locale' })
  @ApiResponse({ status: 401, description: 'Missing or invalid token' })
  async updatePreferences(@Req() req: AuthenticatedRequest, @Body() dto: UpdateLocaleDto) {
    return this.authService.updatePreferredLocale(req.user.userId, dto.locale);
  }

  @Patch('me/profile')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update current user profile (name, phone)' })
  @ApiResponse({ status: 200, description: 'Profile updated' })
  @ApiResponse({ status: 400, description: 'Invalid input' })
  @ApiResponse({ status: 409, description: 'Phone number already in use' })
  @ApiResponse({ status: 401, description: 'Missing or invalid token' })
  async updateProfile(@Req() req: AuthenticatedRequest, @Body() dto: UpdateProfileDto) {
    return this.authService.updateProfile(req.user.userId, dto);
  }

  @Post('me/password')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Change current user password' })
  @ApiResponse({ status: 200, description: 'Password changed successfully' })
  @ApiResponse({
    status: 400,
    description: 'Invalid current password or new password requirements',
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid token' })
  async changePassword(@Req() req: AuthenticatedRequest, @Body() dto: ChangePasswordDto) {
    await this.authService.changePassword(req.user.userId, dto);
    return { message: 'Password changed successfully' };
  }

  @Post('refresh')
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refresh access token (cookie or body transport)' })
  @ApiResponse({ status: 200, description: 'Token refreshed' })
  @ApiResponse({ status: 401, description: 'Invalid refresh token' })
  async refresh(
    @Body() dto: RefreshDto,
    @Req() req: CookieBearingRequest,
    @Res({ passthrough: true }) res: CookieBearingResponse,
  ) {
    const refreshToken = dto.refreshToken ?? readRefreshCookie(req);
    if (!refreshToken) {
      throw new BadRequestException('Refresh token required (body or arp_rt cookie)');
    }
    const result = await this.authService.refresh(refreshToken);
    setRefreshCookie(res, result.refreshToken);
    const { refreshToken: _rt, ...body } = result;
    return body;
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Logout current session' })
  @ApiResponse({ status: 200, description: 'Logout successful' })
  @ApiResponse({ status: 401, description: 'Missing or invalid token' })
  async logout(
    @Req() req: AuthenticatedRequest & CookieBearingRequest,
    @Body() dto: LogoutDto,
    @Res({ passthrough: true }) res: CookieBearingResponse,
  ) {
    const refreshToken = dto.refreshToken ?? readRefreshCookie(req);
    if (!refreshToken) {
      // Without the refresh token we cannot identify which session to
      // revoke — fail loudly rather than silently leaving it alive.
      throw new BadRequestException('Refresh token required (body or arp_rt cookie)');
    }
    await this.authService.logoutSession(req.user.userId, refreshToken);
    clearRefreshCookie(res);
    return { message: 'Logout successful' };
  }

  @Post('logout-all')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Logout from all devices' })
  @ApiResponse({ status: 200, description: 'All sessions revoked' })
  @ApiResponse({ status: 401, description: 'Missing or invalid token' })
  async logoutAll(@Req() req: AuthenticatedRequest) {
    await this.authService.logoutAll(req.user.userId);
    return { message: 'All sessions revoked' };
  }

  /**
   * Public invite acceptance — creates the account (password only) and
   * accepts the emailed invitation in one step. Lives under /auth because
   * it needs the identity module's password hashing; EmailModule cannot
   * import IdentityModule (circular).
   */
  @Post('invitations/setup')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Create account from invitation token and accept it' })
  @ApiResponse({ status: 200, description: 'Account created and invitation accepted' })
  @ApiResponse({ status: 400, description: 'Invalid/expired token or weak password' })
  @ApiResponse({ status: 404, description: 'Invitation not found' })
  @ApiResponse({ status: 409, description: 'Email already registered' })
  async setupInvitation(@Body() dto: SetupInvitationDto) {
    return this.authService.setupInvitationAccount(dto);
  }

  @Post('verify-email')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify email address with 6-digit code' })
  @ApiResponse({ status: 200, description: 'Email verified successfully' })
  @ApiResponse({ status: 400, description: 'Invalid or expired code' })
  async verifyEmail(@Body() dto: VerifyEmailDto) {
    return this.authService.verifyEmail(dto.code);
  }

  @Post('resend-verification')
  @Public()
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resend email verification' })
  @ApiResponse({ status: 200, description: 'Verification email sent' })
  async resendVerification(@Body() dto: ResendVerificationDto) {
    await this.authService.resendVerificationEmail(dto.email);
    return { message: 'If the email exists, a verification code has been sent' };
  }

  @Post('forgot-password')
  @Public()
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request password reset' })
  @ApiResponse({ status: 200, description: 'Password reset email sent' })
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    await this.authService.forgotPassword(dto.email);
    return { message: 'If the email exists, a password reset link has been sent' };
  }

  @Post('reset-password')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset password with token' })
  @ApiResponse({ status: 200, description: 'Password reset successfully' })
  @ApiResponse({ status: 400, description: 'Invalid or expired token' })
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto.token, dto.newPassword);
  }
}
