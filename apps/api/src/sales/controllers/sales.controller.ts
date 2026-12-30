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
import { SalesService } from '../services/sales.service';
import { CreateReturnDto, CreateSaleDto, SaleQueryDto, VoidSaleDto } from '../dto/sales.dto';

interface AuthenticatedRequest {
  user: { userId: string };
}

@ApiTags('sales')
@ApiBearerAuth()
@Controller('api/v1/businesses/:businessId')
@UseGuards(JwtAuthGuard, BusinessAccessGuard)
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @Get('pos/sellable')
  @ApiOperation({ summary: 'Sellable items with branch availability and server prices' })
  listSellable(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query('branchId', ParseUUIDPipe) branchId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sales.listSellable(req.user.userId, businessId, branchId);
  }

  @Post('branches/:branchId/sales')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(BranchAccessGuard)
  @ApiOperation({ summary: 'Checkout — atomic sale + stock deduction + payment + receipt' })
  checkout(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Body() dto: CreateSaleDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sales.checkout(req.user.userId, businessId, branchId, dto);
  }

  @Get('sales')
  @ApiOperation({ summary: 'Sales history with filters and pagination' })
  listSales(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: SaleQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sales.listSales(req.user.userId, businessId, query);
  }

  @Get('sales/:saleId')
  @ApiOperation({ summary: 'Sale detail incl. lines, payments and receipt number' })
  getSale(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('saleId', ParseUUIDPipe) saleId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sales.getSale(req.user.userId, businessId, saleId);
  }

  @Post('sales/:saleId/void')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Void a completed sale and restore stock (sales.view+)' })
  voidSale(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('saleId', ParseUUIDPipe) saleId: string,
    @Body() dto: VoidSaleDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sales.voidSale(req.user.userId, businessId, saleId, dto);
  }

  @Get('returns')
  @ApiOperation({ summary: 'List sales returns' })
  listReturns(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sales.listReturns(req.user.userId, businessId);
  }

  @Post('sales/:saleId/returns')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create + approve a return with restock and refund record' })
  createReturn(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('saleId', ParseUUIDPipe) saleId: string,
    @Body() dto: CreateReturnDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.sales.createReturn(req.user.userId, businessId, saleId, dto);
  }
}
