import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  UseGuards,
  Req,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { IsArray, IsString, IsUUID } from 'class-validator';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard';
import { NotificationService } from './notification.service';

interface AuthenticatedRequest {
  user: { userId: string };
}

class MarkReadDto {
  @IsArray()
  @IsString({ each: true })
  @IsUUID(undefined, { each: true })
  ids!: string[];

  @IsString()
  @IsUUID()
  businessId!: string;
}

@ApiTags('notifications')
@Controller('v1/notifications')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class NotificationController {
  constructor(private readonly notificationService: NotificationService) {}

  @Get()
  @ApiOperation({ summary: 'List in-app notifications for the current user' })
  @ApiResponse({ status: 200, description: 'Notifications retrieved' })
  @ApiQuery({ name: 'businessId', required: true })
  @ApiQuery({ name: 'limit', required: false })
  async list(
    @Req() req: AuthenticatedRequest,
    @Query('businessId') businessId: string,
    @Query('limit') limit?: string,
  ) {
    const parsedLimit = limit ? Math.min(parseInt(limit, 10) || 50, 100) : 50;
    return this.notificationService.listForUser(req.user.userId, businessId, parsedLimit);
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Get count of unread notifications' })
  @ApiQuery({ name: 'businessId', required: true })
  async unreadCount(@Req() req: AuthenticatedRequest, @Query('businessId') businessId: string) {
    const count = await this.notificationService.unreadCount(req.user.userId, businessId);
    return { count };
  }

  @Post('mark-read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark notifications as read' })
  @ApiResponse({ status: 200, description: 'Notifications marked as read' })
  async markRead(@Req() req: AuthenticatedRequest, @Body() dto: MarkReadDto) {
    await this.notificationService.markAsRead(req.user.userId, dto.businessId, dto.ids);
    return { marked: dto.ids.length };
  }
}
