import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Joi from 'joi';
import { PhonePeEnvironment } from './enums/phonepe.enum';
import type {
  PhonePeConfig,
  PhonePeCreatePaymentRequest,
  PhonePeCreatePaymentResponse,
  PhonePeOrderStatusResponse,
} from './interfaces/phonepe.interface';
import { PhonePeTokenService } from './phonepe-token.service';
import {
  invalidProviderResponse,
  providerBodyError,
  providerHttpError,
  providerTransportError,
} from './phonepe-provider.errors';

// All provider URL selection and endpoint paths belong exclusively to this file.
const BASE_URLS = {
  [PhonePeEnvironment.SANDBOX]: {
    auth: 'https://api-preprod.phonepe.com/apis/pg-sandbox',
    api: 'https://api-preprod.phonepe.com/apis/pg-sandbox',
  },
  [PhonePeEnvironment.PRODUCTION]: {
    auth: 'https://api.phonepe.com/apis/identity-manager',
    api: 'https://api.phonepe.com/apis/pg',
  },
} as const;
const amount = Joi.number()
  .integer()
  .min(0)
  .max(Number.MAX_SAFE_INTEGER)
  .required();
const detail = Joi.object({
  amount: Joi.number().integer().min(0).max(Number.MAX_SAFE_INTEGER),
  state: Joi.string(),
  transactionId: Joi.string(),
  paymentMode: Joi.string(),
  rail: Joi.object().unknown(true),
}).unknown(true);
const paymentResponse = Joi.object({
  orderId: Joi.string().required(),
  state: Joi.string().valid('PENDING').required(),
  expireAt: Joi.number().integer().positive().required(),
  redirectUrl: Joi.string()
    .uri({ scheme: ['https'] })
    .required(),
}).unknown(true);
const orderResponse = Joi.object({
  orderId: Joi.string().required(),
  state: Joi.string().valid('PENDING', 'COMPLETED', 'FAILED').required(),
  amount,
  paymentDetails: Joi.array().items(detail),
  errorCode: Joi.string(),
  detailedErrorCode: Joi.string(),
}).unknown(true);

@Injectable()
export class PhonePeClientService {
  private readonly logger = new Logger(PhonePeClientService.name);
  private readonly config: PhonePeConfig;
  private readonly urls: { auth: string; api: string };

  constructor(
    config: ConfigService,
    private readonly tokens: PhonePeTokenService,
  ) {
    this.config = config.getOrThrow<PhonePeConfig>('phonepe');
    this.urls = BASE_URLS[this.config.environment];
  }

  createPayment(
    request: PhonePeCreatePaymentRequest,
  ): Promise<PhonePeCreatePaymentResponse> {
    return this.request(
      'POST',
      '/checkout/v2/pay',
      'payment.create',
      request.merchantOrderId,
      paymentResponse,
      request,
    );
  }

  getOrderStatus(
    merchantOrderId: string,
    details = false,
  ): Promise<PhonePeOrderStatusResponse> {
    return this.request(
      'GET',
      `/checkout/v2/order/${encodeURIComponent(merchantOrderId)}/status?details=${details ? 'true' : 'false'}&errorContext=true`,
      'payment.status',
      merchantOrderId,
      orderResponse,
    );
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    operation: string,
    merchantOrderId: string | undefined,
    schema: Joi.ObjectSchema<T>,
    body?: PhonePeCreatePaymentRequest,
  ): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.tokens.getAccessToken(
        `${this.urls.auth}/v1/oauth/token`,
      );
      const signal = AbortSignal.timeout(this.config.httpTimeoutMs);
      const started = Date.now();
      let status: number | undefined;
      try {
        let response: Response;
        try {
          response = await fetch(`${this.urls.api}${path}`, {
            method,
            redirect: 'error',
            signal,
            headers: {
              Authorization: `O-Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
          });
        } catch (error) {
          throw providerTransportError(error, signal);
        }
        status = response.status;
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          if (response.status === 401) {
            this.tokens.invalidate();
            if (attempt === 0) continue;
          }
          throw providerHttpError(response.status);
        }
        let payload: unknown;
        try {
          payload = await response.json();
          signal.throwIfAborted();
        } catch (error) {
          throw providerBodyError(error, signal);
        }
        const result: Joi.ValidationResult<T> = schema.validate(payload, {
          convert: false,
        });
        if (result.error) throw invalidProviderResponse();
        return result.value;
      } finally {
        // Logical endpoint avoids URLs, query strings, headers and instrument data.
        this.logger.log({
          method,
          endpoint: operation,
          merchantOrderId: merchantOrderId ?? null,
          status: status ?? null,
          durationMs: Date.now() - started,
          attempt: attempt + 1,
        });
      }
    }
    throw invalidProviderResponse();
  }
}
