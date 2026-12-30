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
import { InventoryService } from '../services/inventory.service';
import { StocktakeService } from '../services/stocktake.service';
import { TransferService } from '../services/transfer.service';
import {
  BalanceQueryDto,
  BatchQueryDto,
  CreateAdjustmentDto,
  CreateReceiptDto,
  CreateStocktakeDto,
  CreateTransferDto,
  ExpiryQueryDto,
  MovementQueryDto,
  QuarantineBatchDto,
  ReceiveTransferDto,
  SubmitStocktakeCountsDto,
} from '../dto/inventory.dto';

interface AuthenticatedRequest {
  user: { userId: string };
}

/**
 * Inventory endpoints — tenant-scoped by :businessId.
 *
 * Authorization is enforced inside the services (ANY-of permission sets:
 * VIEW = manage|records|physical, PHYSICAL = manage|physical,
 * APPROVE = manage) because PermissionGuard only supports AND semantics.
 * Branch-scoped mutation routes additionally run BranchAccessGuard.
 */
@ApiTags('inventory')
@ApiBearerAuth()
@Controller('api/v1/businesses/:businessId/inventory')
@UseGuards(JwtAuthGuard, BusinessAccessGuard)
export class InventoryController {
  constructor(
    private readonly inventory: InventoryService,
    private readonly stocktakes: StocktakeService,
    private readonly transfers: TransferService,
  ) {}

  // -- Balances -------------------------------------------------------------

  @Get('balances')
  @ApiOperation({ summary: 'List stock balances (on-hand / reserved / in-transit)' })
  listBalances(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: BalanceQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.inventory.listBalances(req.user.userId, businessId, query);
  }

  @Get('balances/lookup')
  @ApiOperation({ summary: 'Single balance by branch + product + variant' })
  getBalance(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query('branchId', ParseUUIDPipe) branchId: string,
    @Query('productId', ParseUUIDPipe) productId: string,
    @Query('variantId') variantId: string | undefined,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.inventory.getBalance(
      req.user.userId,
      businessId,
      branchId,
      productId,
      variantId || undefined,
    );
  }

  @Get('summary')
  @ApiOperation({ summary: 'Inventory summary metrics' })
  getSummary(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query('branchId') branchId: string | undefined,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.inventory.getSummary(req.user.userId, businessId, branchId || null);
  }

  // -- Movements --------------------------------------------------------------

  @Get('movements')
  @ApiOperation({ summary: 'Stock movement ledger (append-only audit trail)' })
  listMovements(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: MovementQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.inventory.listMovements(req.user.userId, businessId, query);
  }

  // -- Receipts ---------------------------------------------------------------

  @Post('branches/:branchId/receipts')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(BranchAccessGuard)
  @ApiOperation({ summary: 'Receive stock into a branch (auditable RECEIPT movements)' })
  createReceipt(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Body() dto: CreateReceiptDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.inventory.createReceipt(req.user.userId, businessId, branchId, dto);
  }

  @Get('receipts')
  @ApiOperation({ summary: 'List stock receipts' })
  listReceipts(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query('branchId') branchId: string | undefined,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.inventory.listReceipts(req.user.userId, businessId, branchId || undefined);
  }

  @Get('receipts/:receiptId')
  @ApiOperation({ summary: 'Get a stock receipt' })
  getReceipt(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('receiptId', ParseUUIDPipe) receiptId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.inventory.getReceipt(req.user.userId, businessId, receiptId);
  }

  // -- Adjustments --------------------------------------------------------------

  @Post('branches/:branchId/adjustments')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(BranchAccessGuard)
  @ApiOperation({ summary: 'Post stock adjustments (mandatory reasons)' })
  createAdjustment(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Body() dto: CreateAdjustmentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.inventory.createAdjustment(req.user.userId, businessId, branchId, dto);
  }

  // -- Stocktakes -----------------------------------------------------------------

  @Get('stocktakes')
  @ApiOperation({ summary: 'List stocktake sessions' })
  listStocktakes(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query('branchId') branchId: string | undefined,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.stocktakes.list(req.user.userId, businessId, branchId || undefined);
  }

  @Post('branches/:branchId/stocktakes')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(BranchAccessGuard)
  @ApiOperation({ summary: 'Create a stocktake with a system-quantity snapshot' })
  createStocktake(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Body() dto: CreateStocktakeDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.stocktakes.create(req.user.userId, businessId, branchId, dto);
  }

  @Get('stocktakes/:stocktakeId')
  @ApiOperation({ summary: 'Get a stocktake session' })
  getStocktake(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('stocktakeId', ParseUUIDPipe) stocktakeId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.stocktakes.get(req.user.userId, businessId, stocktakeId);
  }

  @Post('stocktakes/:stocktakeId/counts')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit physical counts for stocktake lines' })
  submitCounts(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('stocktakeId', ParseUUIDPipe) stocktakeId: string,
    @Body() dto: SubmitStocktakeCountsDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.stocktakes.submitCounts(req.user.userId, businessId, stocktakeId, dto);
  }

  @Post('stocktakes/:stocktakeId/submit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit stocktake for review (all lines must be counted)' })
  submitStocktake(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('stocktakeId', ParseUUIDPipe) stocktakeId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.stocktakes.submit(req.user.userId, businessId, stocktakeId);
  }

  @Post('stocktakes/:stocktakeId/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve and post stocktake reconciliation (inventory.manage)' })
  completeStocktake(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('stocktakeId', ParseUUIDPipe) stocktakeId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.stocktakes.complete(req.user.userId, businessId, stocktakeId);
  }

  @Post('stocktakes/:stocktakeId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a stocktake' })
  cancelStocktake(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('stocktakeId', ParseUUIDPipe) stocktakeId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.stocktakes.cancel(req.user.userId, businessId, stocktakeId);
  }

  // -- Transfers ---------------------------------------------------------------------

  @Get('transfers')
  @ApiOperation({ summary: 'List stock transfers' })
  listTransfers(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query('branchId') branchId: string | undefined,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.transfers.list(req.user.userId, businessId, branchId || undefined);
  }

  @Post('transfers')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a branch-to-branch transfer' })
  createTransfer(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() dto: CreateTransferDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.transfers.create(req.user.userId, businessId, dto);
  }

  @Get('transfers/:transferId')
  @ApiOperation({ summary: 'Get a stock transfer' })
  getTransfer(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('transferId', ParseUUIDPipe) transferId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.transfers.get(req.user.userId, businessId, transferId);
  }

  @Post('transfers/:transferId/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve a draft transfer (inventory.manage)' })
  approveTransfer(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('transferId', ParseUUIDPipe) transferId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.transfers.approve(req.user.userId, businessId, transferId);
  }

  @Post('transfers/:transferId/dispatch')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Dispatch an approved transfer (decrements source stock)' })
  dispatchTransfer(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('transferId', ParseUUIDPipe) transferId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.transfers.dispatch(req.user.userId, businessId, transferId);
  }

  @Post('transfers/:transferId/receive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Receive a transfer (full or partial)' })
  receiveTransfer(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('transferId', ParseUUIDPipe) transferId: string,
    @Body() dto: ReceiveTransferDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.transfers.receive(req.user.userId, businessId, transferId, dto);
  }

  @Post('transfers/:transferId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a draft/approved transfer' })
  cancelTransfer(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('transferId', ParseUUIDPipe) transferId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.transfers.cancel(req.user.userId, businessId, transferId);
  }

  // -- Batches / expiry / quarantine ----------------------------------------------------

  @Get('batches')
  @ApiOperation({ summary: 'List inventory batches' })
  listBatches(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: BatchQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.inventory.listBatches(req.user.userId, businessId, query);
  }

  @Get('expiry')
  @ApiOperation({ summary: 'Expiry tracking — batches with expiry dates' })
  listExpiry(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: ExpiryQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.inventory.listExpiry(req.user.userId, businessId, query);
  }

  @Post('branches/:branchId/batches/:batchId/quarantine')
  @HttpCode(HttpStatus.OK)
  @UseGuards(BranchAccessGuard)
  @ApiOperation({ summary: 'Quarantine a batch (moves it to QUARANTINE location)' })
  quarantineBatch(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Param('batchId', ParseUUIDPipe) batchId: string,
    @Body() dto: QuarantineBatchDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.inventory.quarantineBatch(req.user.userId, businessId, branchId, batchId, dto);
  }

  @Post('branches/:branchId/batches/:batchId/release')
  @HttpCode(HttpStatus.OK)
  @UseGuards(BranchAccessGuard)
  @ApiOperation({ summary: 'Release a quarantined batch back to ACTIVE' })
  releaseBatch(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Param('batchId', ParseUUIDPipe) batchId: string,
    @Body() dto: QuarantineBatchDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.inventory.releaseBatch(req.user.userId, businessId, branchId, batchId, dto);
  }
}
