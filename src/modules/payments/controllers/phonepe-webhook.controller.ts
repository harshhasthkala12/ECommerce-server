import {
  Controller,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Req,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiBody,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { createHash, randomUUID } from 'node:crypto';
import type { Request } from 'express';
import { Public } from '../../../common/decorators/public.decorator';
import { ApplicationException } from '../../../common/exceptions/application.exception';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import {
  MERCHANT_ORDER_ID_MAX_LENGTH,
  MERCHANT_ORDER_ID_PATTERN,
  PAYMENT_WEBHOOK_ACK_BUDGET_MS,
  PAYMENT_WEBHOOK_PROCESSING_LEASE_MS,
} from '../constants/payment.constants';
import {
  PHONEPE_EVENTS,
  PHONEPE_HEADERS,
} from '../constants/phonepe.constants';
import { WebhookAcknowledgementDto } from '../dto/payment-status-response.dto';
import type { PhonePeConfig } from '../interfaces/phonepe.interface';
import type { NewWebhookEvent } from '../interfaces/payment.interface';
import { PaymentService } from '../payment.service';
import { PhonePeSignatureService } from '../phonepe-signature.service';
import { PaymentRepository } from '../repositories/payment.repository';
import { WebhookEventRepository } from '../repositories/webhook-event.repository';
import type { WebhookEvent } from '../schemas/webhook-event.schema';

@ApiTags('PhonePe callbacks')
@Controller('payments/phonepe')
export class PhonePeWebhookController {
  private readonly logger = new Logger(PhonePeWebhookController.name);
  constructor(
    private readonly signatures: PhonePeSignatureService,
    private readonly events: WebhookEventRepository,
    private readonly attempts: PaymentRepository,
    private readonly payments: PaymentService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Receive authenticated PhonePe callbacks',
    description:
      'Register this public HTTPS callback in the sandbox dashboard with the configured webhook credentials. SHA256(username:password) hex Authorization is recommended; optional SHA256 prefix and hex case are accepted. SHA authenticates credentials, not body integrity; provider status remains authoritative. Optional HMAC is provisional until a real sandbox sample is verified. Duplicate deliveries are acknowledged. A durable receipt is required before acknowledgement; reconciliation can continue or be recovered after the 2.5 second application budget. Scheduling recovery is a later deployment task.',
  })
  @ApiHeader({
    name: 'Authorization',
    required: false,
    description:
      'Required in default SHA mode: SHA256(username:password) hex, optionally prefixed with SHA256 and a space.',
  })
  @ApiHeader({
    name: 'x-phonepe-checksum-key-id',
    required: false,
    description:
      'Required in configured HMAC mode; resolved through the rotation-ready key lookup.',
  })
  @ApiHeader({
    name: 'x-phonepe-checksum-signature',
    required: false,
    description:
      'Required in HMAC mode: provisional HMAC-SHA256 hex over exact raw bytes. Sandbox compatibility must be verified before enabling.',
  })
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: true,
      required: ['event', 'payload'],
      properties: {
        event: { type: 'string', example: PHONEPE_EVENTS.completed },
        payload: {
          type: 'object',
          additionalProperties: true,
          properties: {
            merchantOrderId: {
              type: 'string',
              description:
                'Required for supported checkout completion/failure events.',
            },
          },
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    type: WebhookAcknowledgementDto,
    description:
      'Standard envelope; data.received acknowledges durable storage, including duplicates, unknown attempts and deferred processing.',
  })
  @ApiResponse({
    status: 400,
    description: 'Missing/invalid required event fields.',
  })
  @ApiResponse({
    status: 401,
    description:
      'Invalid signature or unavailable/empty raw body; no receipt is written.',
  })
  @ApiResponse({
    status: 503,
    description:
      'Durable receipt could not be confirmed within the budget. Retry delivery.',
  })
  async webhook(
    @Req() request: RawBodyRequest<Request>,
  ): Promise<WebhookAcknowledgementDto> {
    const deadline = Date.now() + PAYMENT_WEBHOOK_ACK_BUDGET_MS;
    if (
      !Buffer.isBuffer(request.rawBody) ||
      request.rawBody.length === 0 ||
      this.duplicateSignatureHeaders(request.rawHeaders) ||
      !this.signatures.verify(request.headers, request.rawBody)
    ) {
      throw new ApplicationException(
        'Invalid webhook authentication',
        ERROR_CODES.WEBHOOK_SIGNATURE_INVALID,
        HttpStatus.UNAUTHORIZED,
      );
    }
    const parsed = this.parse(request.body as unknown);
    const receipt = await this.withinBudget(
      this.store({
        ...parsed,
        dedupeKey: createHash('sha256').update(request.rawBody).digest('hex'),
        signatureMode:
          this.config.getOrThrow<PhonePeConfig>('phonepe').webhook.authMode,
        receivedAt: new Date(),
      }),
      deadline,
    );
    if (!receipt.done) throw this.storageError();
    // processEvent absorbs failures: no unhandled rejection after an early ACK.
    await this.withinBudget(this.processEvent(receipt.value), deadline);
    return { received: true };
  }

  /** Internal recovery entry point, intentionally has no HTTP decorator/schedule. */
  async recoverUnprocessedEvents(
    before = new Date(),
    limit = 50,
  ): Promise<{ processed: number; deferred: number }> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000)
      throw new RangeError('Invalid webhook recovery batch size');
    const events = await this.events.findUnprocessedBefore(before, limit);
    let processed = 0;
    for (const event of events) if (await this.processEvent(event)) processed++;
    return { processed, deferred: events.length - processed };
  }

  private parse(body: unknown): Pick<NewWebhookEvent, 'event' | 'payload'> {
    if (
      !this.object(body) ||
      typeof body.event !== 'string' ||
      !/^[a-z][a-z0-9_.-]{0,119}$/.test(body.event) ||
      !this.object(body.payload)
    )
      throw this.invalidEvent();
    if (this.supported(body.event)) {
      const id = body.payload.merchantOrderId;
      if (
        typeof id !== 'string' ||
        id.length > MERCHANT_ORDER_ID_MAX_LENGTH ||
        !MERCHANT_ORDER_ID_PATTERN.test(id)
      )
        throw this.invalidEvent();
    }
    return { event: body.event, payload: body.payload };
  }
  private object(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
  private duplicateSignatureHeaders(
    rawHeaders: readonly string[] | undefined,
  ): boolean {
    const signatureNames: readonly string[] = Object.values(PHONEPE_HEADERS);
    const seen = new Set<string>();
    for (let index = 0; index < (rawHeaders?.length ?? 0); index += 2) {
      const name = rawHeaders?.[index]?.toLowerCase();
      if (!name || !signatureNames.includes(name)) continue;
      if (seen.has(name)) return true;
      seen.add(name);
    }
    return false;
  }
  private supported(event: string): boolean {
    return (
      event === PHONEPE_EVENTS.completed || event === PHONEPE_EVENTS.failed
    );
  }
  private invalidEvent(): ApplicationException {
    return new ApplicationException(
      'Invalid required webhook fields',
      ERROR_CODES.PAYMENT_WEBHOOK_INVALID_EVENT,
      HttpStatus.BAD_REQUEST,
    );
  }
  private storageError(): ApplicationException {
    return new ApplicationException(
      'Webhook receipt unavailable; retry delivery',
      ERROR_CODES.PAYMENT_WEBHOOK_STORE_FAILED,
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
  private async store(data: NewWebhookEvent): Promise<WebhookEvent> {
    try {
      return await this.events.create(data);
    } catch (error: unknown) {
      if (this.object(error) && error.code === 11000) {
        try {
          const existing = await this.events.findByDedupeKey(data.dedupeKey);
          if (existing) return existing;
        } catch {
          /* Hide database diagnostics and credentials. */
        }
      }
      throw this.storageError();
    }
  }
  private async processEvent(event: WebhookEvent): Promise<boolean> {
    if (event.processed) return true;
    const owner = randomUUID();
    const started = Date.now();
    let identity: Record<string, unknown> = {};
    try {
      const claim = await this.events.claimProcessing(
        event._id,
        owner,
        new Date(started),
        new Date(started + PAYMENT_WEBHOOK_PROCESSING_LEASE_MS),
      );
      if (claim.modifiedCount !== 1) return false;
      const merchantOrderId = event.payload.merchantOrderId;
      if (this.supported(event.event) && typeof merchantOrderId === 'string') {
        const payment =
          await this.attempts.findByMerchantOrderId(merchantOrderId);
        if (payment) {
          // Log only identifiers loaded from our own persistence, never payload/header content.
          identity = {
            orderNumber: payment.orderNumber,
            merchantOrderId: payment.merchantOrderId,
            attempt: payment.attempt,
          };
          const result = await this.payments.reconcile(
            payment.merchantOrderId,
            'webhook',
          );
          identity.providerState = result.state;
        }
      }
      const marked = await this.events.markProcessed(event._id, owner);
      if (marked.modifiedCount !== 1) {
        const stored = await this.events.findByDedupeKey(event.dedupeKey);
        if (!stored?.processed) throw new Error('Receipt marker not applied');
      }
      this.logger.log({
        ...identity,
        path: 'webhook',
        durationMs: Date.now() - started,
        outcome: 'processed',
      });
      return true;
    } catch (error: unknown) {
      const code =
        error instanceof ApplicationException &&
        Object.values(ERROR_CODES).some((value) => value === error.errorCode)
          ? error.errorCode
          : ERROR_CODES.PAYMENT_WEBHOOK_PROCESSING_FAILED;
      try {
        await this.events.recordProcessingError(event._id, code, owner);
      } catch {
        /* Leave the durable receipt recoverable after its lease expires. */
      }
      this.logger.warn({
        ...identity,
        path: 'webhook',
        durationMs: Date.now() - started,
        errorCode: code,
        outcome: 'deferred',
      });
      return false;
    }
  }
  private async withinBudget<T>(
    task: Promise<T>,
    deadline: number,
  ): Promise<{ done: true; value: T } | { done: false }> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        task.then((value) => ({ done: true as const, value })),
        new Promise<{ done: false }>((resolve) => {
          timer = setTimeout(
            () => resolve({ done: false }),
            Math.max(0, deadline - Date.now()),
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
