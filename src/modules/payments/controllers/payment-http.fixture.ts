/* eslint-disable @typescript-eslint/require-await -- Async persistence doubles deliberately preserve Promise/throw semantics. */
import { ConfigService } from '@nestjs/config';
import { Types } from 'mongoose';
import { createHash } from 'node:crypto';
import { PhonePeWebhookAuthMode } from '../enums/phonepe.enum';
import { PaymentAttemptState } from '../enums/payment-attempt-state.enum';
import { PaymentStatus } from '../../orders/enums/order-status.enum';
import type {
  NewWebhookEvent,
  PaymentAttemptResult,
} from '../interfaces/payment.interface';
import type { WebhookEvent } from '../schemas/webhook-event.schema';
import { PhonePeSignatureService } from '../phonepe-signature.service';
import { PhonePeWebhookController } from './phonepe-webhook.controller';

// Synthetic credentials and persistence doubles; no database/provider is contacted.
export const TEST_ORDER_NUMBER = 'ORD-20260918-ABCDEF123456';
export const TEST_MERCHANT_ID = `${TEST_ORDER_NUMBER}-1`;
export const TEST_GUEST_TOKEN = 'a'.repeat(43);
export const TEST_RAW_EVENT = JSON.stringify({
  event: 'checkout.order.completed',
  payload: { merchantOrderId: TEST_MERCHANT_ID, addedByProvider: true },
  extraProviderField: 'allowed',
});
export const TEST_SHA = createHash('sha256')
  .update('test-user:test-password')
  .digest('hex');

export function webhookFixture() {
  const phonepe = {
    webhook: {
      authMode: PhonePeWebhookAuthMode.SHA,
      username: 'test-user',
      password: 'test-password',
    },
  };
  const config = new ConfigService({
    phonepe,
    orderAccessSecret: 'test-only-access-secret',
  });
  const signatures = new PhonePeSignatureService(config, {
    getSecret: (key) => (key === 'test-key' ? 'test-hmac-secret' : undefined),
  });
  const rows = new Map<string, WebhookEvent>();
  const events = {
    create: jest.fn(async (data: NewWebhookEvent) => {
      if (rows.has(data.dedupeKey))
        throw Object.assign(new Error('duplicate'), { code: 11000 });
      const event: WebhookEvent = {
        ...data,
        _id: new Types.ObjectId(),
        processed: false,
        createdAt: data.receivedAt,
        updatedAt: data.receivedAt,
      };
      rows.set(data.dedupeKey, event);
      return event;
    }),
    findByDedupeKey: jest.fn(async (key: string) => rows.get(key) ?? null),
    claimProcessing: jest.fn(
      async (id: Types.ObjectId, owner: string, now: Date, until: Date) => {
        const row = [...rows.values()].find((value) => value._id.equals(id));
        if (
          !row ||
          row.processed ||
          (row.processingLeaseUntil && row.processingLeaseUntil > now)
        )
          return { modifiedCount: 0 };
        row.processingOwner = owner;
        row.processingLeaseUntil = until;
        return { modifiedCount: 1 };
      },
    ),
    markProcessed: jest.fn(async (id: Types.ObjectId, owner: string) => {
      const row = [...rows.values()].find((value) => value._id.equals(id));
      if (!row || row.processed || row.processingOwner !== owner)
        return { modifiedCount: 0 };
      row.processed = true;
      delete row.processingError;
      delete row.processingOwner;
      delete row.processingLeaseUntil;
      return { modifiedCount: 1 };
    }),
    recordProcessingError: jest.fn(
      async (id: Types.ObjectId, code: string, owner: string) => {
        const row = [...rows.values()].find((value) => value._id.equals(id));
        if (!row || row.processed || row.processingOwner !== owner)
          return { modifiedCount: 0 };
        row.processingError = code;
        delete row.processingOwner;
        delete row.processingLeaseUntil;
        return { modifiedCount: 1 };
      },
    ),
    findUnprocessedBefore: jest.fn(async (before: Date, limit: number) =>
      [...rows.values()]
        .filter((row) => !row.processed && row.receivedAt <= before)
        .sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime())
        .slice(0, limit),
    ),
  };
  const attempts = {
    findByMerchantOrderId: jest.fn(async (id: string) =>
      id === TEST_MERCHANT_ID
        ? {
            orderNumber: TEST_ORDER_NUMBER,
            merchantOrderId: TEST_MERCHANT_ID,
            attempt: 1,
          }
        : null,
    ),
  };
  const payments = {
    reconcile: jest.fn(async () => ({ state: PaymentAttemptState.COMPLETED })),
  };
  const controller = new PhonePeWebhookController(
    signatures,
    events as never,
    attempts as never,
    payments as never,
    config,
  );
  return {
    phonepe,
    config,
    signatures,
    rows,
    events,
    attempts,
    payments,
    controller,
  };
}

export function paymentResult(
  state = PaymentAttemptState.PENDING,
): PaymentAttemptResult {
  return {
    merchantOrderId: TEST_MERCHANT_ID,
    amount: 119800,
    currency: 'INR',
    state,
    paymentStatus:
      state === PaymentAttemptState.COMPLETED
        ? PaymentStatus.PAID
        : PaymentStatus.PENDING,
    expireAt: new Date('2026-09-18T18:00:00.000Z'),
    tokenUrl: 'https://checkout.example.test/private',
    attempt: 1,
    pollIntervalMs: 3000,
  };
}
