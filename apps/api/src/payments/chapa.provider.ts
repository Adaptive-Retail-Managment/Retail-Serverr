import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface ChapaInitializeInput {
  amount: number;
  currency: string;
  email: string;
  firstName?: string;
  txRef: string;
  callbackUrl: string;
  returnUrl: string;
  title?: string;
}

export interface ChapaInitializeResult {
  checkoutUrl: string;
  raw: unknown;
}

export interface ChapaVerifyResult {
  /** Chapa transaction status: success | failed | pending */
  status: string;
  amount?: number;
  /** Chapa fee included in `amount`; merchant amount = amount - charge. */
  charge?: number;
  currency?: string;
  raw: unknown;
}

/**
 * Thin Chapa API client (https://developer.chapa.co). All calls are
 * server-side — the secret key never reaches the frontend. Verification is
 * always performed against Chapa's /verify endpoint; redirect parameters
 * are never trusted.
 */
@Injectable()
export class ChapaProvider {
  private readonly logger = new Logger(ChapaProvider.name);

  constructor(private readonly config: ConfigService) {}

  get isConfigured(): boolean {
    return Boolean(this.config.get<string>('CHAPA_SECRET_KEY'));
  }

  private get baseUrl(): string {
    return (this.config.get<string>('CHAPA_BASE_URL') ?? 'https://api.chapa.co').replace(/\/$/, '');
  }

  private get secretKey(): string {
    const key = this.config.get<string>('CHAPA_SECRET_KEY');
    if (!key) {
      throw new ServiceUnavailableException('Chapa is not configured (CHAPA_SECRET_KEY missing)');
    }
    return key;
  }

  async initialize(input: ChapaInitializeInput): Promise<ChapaInitializeResult> {
    const res = await fetch(`${this.baseUrl}/v1/transaction/initialize`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: input.amount,
        currency: input.currency,
        email: input.email,
        first_name: input.firstName,
        tx_ref: input.txRef,
        callback_url: input.callbackUrl,
        return_url: input.returnUrl,
        customization: { title: input.title ?? 'Modern Manage subscription' },
      }),
    });
    const body = (await res.json().catch(() => null)) as {
      status?: string;
      message?: string;
      data?: { checkout_url?: string };
    } | null;
    if (!res.ok || body?.status !== 'success' || !body.data?.checkout_url) {
      // Chapa's own message (e.g. "Invalid key", validation errors) is safe
      // to surface — it never contains credentials. Keeping it in the
      // exception means PaymentsService stores the real reason on the
      // PaymentAttempt instead of an opaque generic failure.
      const detail = body?.message ? `: ${body.message}` : ` (HTTP ${res.status})`;
      this.logger.warn(`Chapa initialize failed: HTTP ${res.status} ${body?.message ?? ''}`);
      throw new ServiceUnavailableException(`Payment provider could not start checkout${detail}`);
    }
    return { checkoutUrl: body.data.checkout_url, raw: body };
  }

  async verify(txRef: string): Promise<ChapaVerifyResult> {
    const res = await fetch(`${this.baseUrl}/v1/transaction/verify/${encodeURIComponent(txRef)}`, {
      headers: { Authorization: `Bearer ${this.secretKey}` },
    });
    const body = (await res.json().catch(() => null)) as {
      status?: string;
      message?: string;
      data?: {
        status?: string;
        amount?: number | string;
        charge?: number | string;
        currency?: string;
      };
    } | null;
    if (!res.ok || body?.status !== 'success' || !body.data) {
      const detail = body?.message ? `: ${body.message}` : ` (HTTP ${res.status})`;
      this.logger.warn(`Chapa verify failed for ${txRef}: HTTP ${res.status}`);
      throw new ServiceUnavailableException(`Payment provider verification failed${detail}`);
    }
    return {
      status: String(body.data.status ?? 'pending').toLowerCase(),
      amount: body.data.amount === undefined ? undefined : Number(body.data.amount),
      charge: body.data.charge === undefined ? undefined : Number(body.data.charge),
      currency: body.data.currency,
      raw: body,
    };
  }
}
