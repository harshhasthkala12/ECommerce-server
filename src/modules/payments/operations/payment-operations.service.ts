import { HttpStatus, Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ApplicationException } from '../../../common/exceptions/application.exception';
import type { EmailSweepResult } from '../../notifications/interfaces/mail.interface';
import { OrderEmailService } from '../../notifications/services/order-email.service';
import {
  PAYMENT_SWEEP_AGE_MS,
  PAYMENT_SWEEP_LIMIT,
} from '../constants/payment.constants';
import { PhonePeWebhookController } from '../controllers/phonepe-webhook.controller';
import { PaymentService } from '../payment.service';

export interface PaymentMaintenanceOptions {
  limit?: number;
  olderThanMs?: number;
}
export interface PaymentMaintenanceResult {
  attempts?: { examined: number; succeeded: number; failed: number };
  webhooks?: { processed: number; deferred: number };
  emails?: EmailSweepResult;
  failedStages: ('attempts' | 'webhooks' | 'emails')[];
  durationMs: number;
}

export function validateMaintenanceOptions(
  options: PaymentMaintenanceOptions,
): { limit: number; olderThanMs: number } {
  const limit = options.limit ?? PAYMENT_SWEEP_LIMIT;
  const olderThanMs = options.olderThanMs ?? PAYMENT_SWEEP_AGE_MS;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 1000 ||
    !Number.isSafeInteger(olderThanMs) ||
    olderThanMs < 0
  ) {
    throw new ApplicationException(
      'Invalid reconciliation batch parameters',
      'INVALID_RECONCILIATION_BATCH',
      HttpStatus.BAD_REQUEST,
    );
  }
  return { limit, olderThanMs };
}

/** Trusted application context only. No route, timer, scheduler or refund operation. */
@Injectable()
export class PaymentOperationsService {
  private readonly logger = new Logger(PaymentOperationsService.name);
  private running?: Promise<PaymentMaintenanceResult>;
  constructor(
    private readonly payments: PaymentService,
    private readonly modules: ModuleRef,
    @Optional() private readonly orderEmails?: OrderEmailService,
  ) {}

  runBatch(
    options: PaymentMaintenanceOptions = {},
  ): Promise<PaymentMaintenanceResult> {
    const validated = validateMaintenanceOptions(options);
    // Per-process single flight only; durable attempt CAS/event leases protect other processes.
    if (this.running) return this.running;
    const running = this.execute(validated).finally(() => {
      if (this.running === running) this.running = undefined;
    });
    this.running = running;
    return running;
  }

  private async execute(options: {
    limit: number;
    olderThanMs: number;
  }): Promise<PaymentMaintenanceResult> {
    const started = Date.now();
    const result: PaymentMaintenanceResult = {
      failedStages: [],
      durationMs: 0,
    };
    try {
      result.attempts = await this.payments.reconcilePendingAttempts(
        options.olderThanMs,
        options.limit,
      );
    } catch {
      result.failedStages.push('attempts');
      this.failedStage('attempts');
    }
    try {
      // Reuse the existing receipt engine without moving/changing the signed HTTP flow.
      const webhooks = this.modules.get(PhonePeWebhookController, {
        strict: false,
      });
      result.webhooks = await webhooks.recoverUnprocessedEvents(
        new Date(),
        options.limit,
      );
    } catch {
      result.failedStages.push('webhooks');
      this.failedStage('webhooks');
    }
    if (this.orderEmails) {
      try {
        result.emails = await this.orderEmails.processDue(options.limit);
      } catch {
        result.failedStages.push('emails');
        this.failedStage('emails');
      }
    }
    result.durationMs = Date.now() - started;
    this.logger.log({
      operation: 'payment.maintenance.batch',
      path: 'operations',
      ...options,
      ...result,
    });
    return result;
  }
  private failedStage(stage: 'attempts' | 'webhooks' | 'emails'): void {
    this.logger.warn({
      operation: 'payment.maintenance.stage.failed',
      path: 'operations',
      stage,
      errorCode: 'PAYMENT_MAINTENANCE_STAGE_FAILED',
    });
  }
}
