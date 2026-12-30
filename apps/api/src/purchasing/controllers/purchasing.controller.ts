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
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../identity/guards/jwt-auth.guard';
import { BusinessAccessGuard } from '../../business/guards/business-access.guard';
import { PlanFeatureGuard, RequirePlanFeature } from '../../entitlements/plan-feature.guard';
import { PurchasingService } from '../services/purchasing.service';
import {
  PoActionDto,
  PoInputDto,
  PoQueryDto,
  ReceiveDeliveryDto,
  RecordSupplierPaymentDto,
  SupplierInputDto,
  SupplierQueryDto,
  SupplierStatusDto,
} from '../dto/purchasing.dto';

interface AuthenticatedRequest {
  user: { userId: string };
}

@ApiTags('purchasing')
@ApiBearerAuth()
@Controller('api/v1/businesses/:businessId')
@UseGuards(JwtAuthGuard, BusinessAccessGuard, PlanFeatureGuard)
@RequirePlanFeature('purchasing')
export class PurchasingController {
  constructor(private readonly purchasing: PurchasingService) {}

  // -- Suppliers -------------------------------------------------------------

  @Get('suppliers')
  @ApiOperation({ summary: 'List suppliers' })
  listSuppliers(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: SupplierQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.purchasing.listSuppliers(req.user.userId, businessId, query);
  }

  @Get('suppliers/:supplierId')
  getSupplier(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('supplierId', ParseUUIDPipe) supplierId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.purchasing.getSupplier(req.user.userId, businessId, supplierId);
  }

  @Post('suppliers')
  @HttpCode(HttpStatus.CREATED)
  createSupplier(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() dto: SupplierInputDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.purchasing.createSupplier(req.user.userId, businessId, dto);
  }

  @Patch('suppliers/:supplierId')
  updateSupplier(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('supplierId', ParseUUIDPipe) supplierId: string,
    @Body() dto: SupplierInputDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.purchasing.updateSupplier(req.user.userId, businessId, supplierId, dto);
  }

  @Post('suppliers/:supplierId/status')
  setSupplierStatus(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('supplierId', ParseUUIDPipe) supplierId: string,
    @Body() dto: SupplierStatusDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.purchasing.setSupplierStatus(req.user.userId, businessId, supplierId, dto.status);
  }

  @Get('suppliers/:supplierId/balance')
  @ApiOperation({ summary: 'Outstanding payable balance for a supplier' })
  getSupplierBalance(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('supplierId', ParseUUIDPipe) supplierId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.purchasing.getSupplierBalance(req.user.userId, businessId, supplierId);
  }

  // -- Purchase orders ---------------------------------------------------------

  @Get('purchase-orders')
  @ApiOperation({ summary: 'List purchase orders with filters' })
  listOrders(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: PoQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.purchasing.listOrders(req.user.userId, businessId, query);
  }

  @Post('purchase-orders')
  @HttpCode(HttpStatus.CREATED)
  createOrder(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() dto: PoInputDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.purchasing.createOrder(req.user.userId, businessId, dto);
  }

  @Get('purchase-orders/:orderId')
  getOrder(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.purchasing.getOrder(req.user.userId, businessId, orderId);
  }

  @Patch('purchase-orders/:orderId')
  updateOrder(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() dto: PoInputDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.purchasing.updateOrder(req.user.userId, businessId, orderId, dto);
  }

  @Post('purchase-orders/:orderId/submit')
  @HttpCode(HttpStatus.OK)
  submitOrder(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() dto: PoActionDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.purchasing.submitOrder(req.user.userId, businessId, orderId, dto.idempotencyKey);
  }

  @Post('purchase-orders/:orderId/approve')
  @HttpCode(HttpStatus.OK)
  approveOrder(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() dto: PoActionDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.purchasing.approveOrder(req.user.userId, businessId, orderId, dto.idempotencyKey);
  }

  @Post('purchase-orders/:orderId/reject')
  @HttpCode(HttpStatus.OK)
  rejectOrder(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() dto: PoActionDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.purchasing.rejectOrder(
      req.user.userId,
      businessId,
      orderId,
      dto.reason,
      dto.idempotencyKey,
    );
  }

  @Post('purchase-orders/:orderId/place')
  @HttpCode(HttpStatus.OK)
  placeOrder(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() dto: PoActionDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.purchasing.placeOrder(req.user.userId, businessId, orderId, dto.idempotencyKey);
  }

  @Post('purchase-orders/:orderId/cancel')
  @HttpCode(HttpStatus.OK)
  cancelOrder(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() dto: PoActionDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.purchasing.cancelOrder(
      req.user.userId,
      businessId,
      orderId,
      dto.reason,
      dto.idempotencyKey,
    );
  }

  @Get('purchase-orders/:orderId/deliveries')
  @ApiOperation({ summary: 'List goods receipts (deliveries) for an order' })
  listDeliveries(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.purchasing.listDeliveries(req.user.userId, businessId, orderId);
  }

  @Post('purchase-orders/:orderId/deliveries')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Receive a delivery — stock + batches via StockLedgerService' })
  receiveDelivery(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() dto: ReceiveDeliveryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.purchasing.receiveDelivery(req.user.userId, businessId, orderId, dto);
  }

  // -- Supplier payments ------------------------------------------------------

  @Get('purchase-orders/:orderId/payment-summary')
  @ApiOperation({ summary: 'Total, paid, balance and status for a purchase order' })
  getPaymentSummary(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.purchasing.getPaymentSummary(req.user.userId, businessId, orderId);
  }

  @Get('purchase-orders/:orderId/payments')
  @ApiOperation({ summary: 'Payment history for a purchase order' })
  listPayments(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.purchasing.listPayments(req.user.userId, businessId, orderId);
  }

  @Post('purchase-orders/:orderId/payments')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Record a full or partial supplier payment (liability settlement, not an expense)',
  })
  recordPayment(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() dto: RecordSupplierPaymentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.purchasing.recordPayment(req.user.userId, businessId, orderId, dto);
  }
}
