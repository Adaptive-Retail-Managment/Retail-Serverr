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
}
