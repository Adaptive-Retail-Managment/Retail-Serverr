import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../identity/guards/jwt-auth.guard';
import { BusinessAccessGuard } from '../../business/guards/business-access.guard';
import { BranchAccessGuard } from '../../business/guards/branch-access.guard';
import { RegisterSessionsService } from '../services/register-sessions.service';
import {
  CloseRegisterSessionDto,
  OpenRegisterSessionDto,
  RegisterSessionQueryDto,
} from '../dto/register-session.dto';

interface AuthenticatedRequest {
  user: { userId: string };
}

@ApiTags('sales')
@ApiBearerAuth()
@Controller('v1/businesses/:businessId')
@UseGuards(JwtAuthGuard, BusinessAccessGuard)
export class RegisterSessionsController {
  constructor(private readonly sessions: RegisterSessionsService) {}

  @Post('branches/:branchId/register-sessions')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(BranchAccessGuard)
  @ApiOperation({ summary: 'Open a register session (cashier shift) for a branch' })
  openSession(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Body() dto: OpenRegisterSessionDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sessions.openSession(req.user.userId, businessId, branchId, dto);
  }

  @Get('branches/:branchId/register-sessions/current')
  @ApiOperation({ summary: "Caller's current open register session for a branch" })
  getOpenSession(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sessions.getOpenSession(req.user.userId, businessId, branchId);
  }

  @Get('register-sessions')
  @ApiOperation({ summary: 'Register session history with filters and pagination' })
  listSessions(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: RegisterSessionQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sessions.listSessions(req.user.userId, businessId, query);
  }

  @Get('register-sessions/:sessionId')
  @ApiOperation({ summary: 'Register session detail' })
  getSession(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sessions.getSession(req.user.userId, businessId, sessionId);
  }

  @Post('register-sessions/:sessionId/close')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Close a register session with counted cash and variance' })
  closeSession(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Body() dto: CloseRegisterSessionDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sessions.closeSession(req.user.userId, businessId, sessionId, dto);
  }
}
