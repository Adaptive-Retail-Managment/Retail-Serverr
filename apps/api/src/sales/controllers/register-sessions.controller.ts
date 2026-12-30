import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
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
  EnsureRegisterSessionDto,
  HandoverRegisterSessionDto,
  OpenRegisterSessionDto,
  RecordCashMovementDto,
  RegisterBranchConfigDto,
  RegisterSessionQueryDto,
  UpdateTerminalDto,
} from '../dto/register-session.dto';

interface AuthenticatedRequest {
  user: { userId: string };
}

@ApiTags('sales')
@ApiBearerAuth()
@Controller('api/v1/businesses/:businessId')
@UseGuards(JwtAuthGuard, BusinessAccessGuard)
export class RegisterSessionsController {
  constructor(private readonly sessions: RegisterSessionsService) {}

  // ------------------------------------------------------- branch config

  @Get('branches/:branchId/register-config')
  @UseGuards(BranchAccessGuard)
  @ApiOperation({ summary: 'Register automation config and POS terminals for a branch' })
  getBranchConfig(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sessions.getBranchConfig(req.user.userId, businessId, branchId);
  }

  @Put('branches/:branchId/register-config')
  @HttpCode(HttpStatus.OK)
  @UseGuards(BranchAccessGuard)
  @ApiOperation({ summary: 'Update register automation settings for a branch' })
  updateBranchConfig(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Body() dto: RegisterBranchConfigDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sessions.updateBranchConfig(req.user.userId, businessId, branchId, dto);
  }

  @Patch('branches/:branchId/pos-terminals/:terminalId')
  @HttpCode(HttpStatus.OK)
  @UseGuards(BranchAccessGuard)
  @ApiOperation({ summary: 'Rename a register or set its opening float override' })
  updateTerminal(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Param('terminalId', ParseUUIDPipe) terminalId: string,
    @Body() dto: UpdateTerminalDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sessions.updateTerminal(req.user.userId, businessId, branchId, terminalId, dto);
  }

  // ------------------------------------------------------------ sessions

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

  @Post('branches/:branchId/register-sessions/ensure')
  @HttpCode(HttpStatus.OK)
  @UseGuards(BranchAccessGuard)
  @ApiOperation({
    summary: 'Resume the caller’s open session or auto-open one from branch config',
  })
  ensureSession(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Body() dto: EnsureRegisterSessionDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sessions.ensureSession(req.user.userId, businessId, branchId, dto);
  }

  @Get('branches/:branchId/register-cashiers')
  @UseGuards(BranchAccessGuard)
  @ApiOperation({ summary: 'Members eligible to receive a register handover on this branch' })
  listRegisterCashiers(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sessions.listRegisterCashiers(req.user.userId, businessId, branchId);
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

  @Get('register-sessions/open')
  @ApiOperation({ summary: 'All currently open register sessions (oversight view)' })
  listOpenSessions(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query('branchId', new ParseUUIDPipe({ optional: true })) branchId: string | undefined,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sessions.listOpenSessions(req.user.userId, businessId, branchId);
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
  @ApiOperation({ summary: 'Register session detail incl. handover records' })
  getSession(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sessions.getSession(req.user.userId, businessId, sessionId);
  }

  @Post('register-sessions/:sessionId/movements')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Record a manual cash in/out against an open session' })
  recordMovement(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Body() dto: RecordCashMovementDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sessions.recordMovement(req.user.userId, businessId, sessionId, dto);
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

  @Post('register-sessions/:sessionId/review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Manager review — mark a closed session reconciled' })
  reviewSession(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sessions.reviewSession(req.user.userId, businessId, sessionId);
  }

  @Post('register-sessions/:sessionId/handover')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Count, close and transfer the register to another cashier',
  })
  handover(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Body() dto: HandoverRegisterSessionDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sessions.handover(req.user.userId, businessId, sessionId, dto);
  }
}
