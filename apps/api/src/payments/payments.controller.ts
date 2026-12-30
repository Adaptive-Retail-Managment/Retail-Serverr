import { Body, Controller, Headers, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../identity/guards/jwt-auth.guard';
import { PaymentsService } from './payments.service';
import { InitializePaymentDto, VerifyPaymentDto } from './dto/payment.dto';

interface AuthenticatedRequest {
  user: { userId: string };
}

/** Express request shape needed for raw-body webhook signature checks. */
interface WebhookRequest {
  body: unknown;
  rawBody?: Buffer;
}

@ApiTags('payments')
@Controller('api/v1/payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  /**
   * Start a Chapa checkout for a plan purchase/renewal. Owner-only.
   * The amount is resolved server-side from the PlanPrice catalog.
   */
  @Post('initialize')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Initialize a Chapa checkout for a subscription payment' })
  initialize(
    @Req() req: AuthenticatedRequest,
    @Body() dto: InitializePaymentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.payments.initialize(req.user.userId, dto, idempotencyKey);
  }

  /**
   * Confirm a payment server-side. The browser return URL only carries
   * tx_ref — verification always happens against Chapa's API, so redirect
   * parameters alone can never activate a subscription.
   */
  @Post('verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify a payment attempt with the provider and activate if paid' })
  verify(@Req() req: AuthenticatedRequest, @Body() dto: VerifyPaymentDto) {
    return this.payments.verify(req.user.userId, dto);
  }

  /**
   * Chapa server-to-server webhook. Public by necessity; every event is
   * recorded and re-verified against Chapa before any state change, and
   * duplicate deliveries are ignored.
   */
  @Post('webhook')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Chapa payment webhook receiver' })
  webhook(
    @Req() req: WebhookRequest,
    @Headers('chapa-signature') signature?: string,
    @Headers('x-chapa-signature') signatureAlt?: string,
  ) {
    // rawBody carries the exact bytes Chapa signed; fall back to the parsed
    // body only when raw capture is unavailable (e.g. tests).
    return this.payments.handleWebhook(
      req.body,
      signature ?? signatureAlt,
      req.rawBody?.toString('utf8'),
    );
  }
}
