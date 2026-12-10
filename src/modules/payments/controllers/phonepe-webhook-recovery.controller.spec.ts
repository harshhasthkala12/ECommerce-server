import { Logger } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { createHash } from 'node:crypto';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import { ApplicationException } from '../../../common/exceptions/application.exception';
import {
  PAYMENT_WEBHOOK_ACK_BUDGET_MS,
  PAYMENT_WEBHOOK_PROCESSING_LEASE_MS,
} from '../constants/payment.constants';
import { PaymentAttemptState } from '../enums/payment-attempt-state.enum';
import {
  TEST_RAW_EVENT,
  TEST_SHA,
  TEST_MERCHANT_ID,
  webhookFixture,
} from './payment-http.fixture';

const req = (body = TEST_RAW_EVENT) =>
  ({
    headers: { authorization: TEST_SHA },
    rawBody: Buffer.from(body),
    body: JSON.parse(body) as unknown,
  }) as RawBodyRequest<Request>;

describe('Webhook acknowledgement and durable recovery', () => {
  let fixture: ReturnType<typeof webhookFixture>;
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-09-18T17:00:00Z') });
    fixture = webhookFixture();
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('acknowledges within budget only after a durable receipt; interrupted lease recovers', async () => {
    let complete!: (value: { state: PaymentAttemptState }) => void;
    fixture.payments.reconcile.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const delivery = fixture.controller.webhook(req());
    await jest.advanceTimersByTimeAsync(PAYMENT_WEBHOOK_ACK_BUDGET_MS);
    await expect(delivery).resolves.toEqual({ received: true });
    const event = [...fixture.rows.values()][0];
    expect(event).toBeDefined();
    if (!event) throw new Error('Expected stored webhook event');
    expect(event.processed).toBe(false);
    expect(event.processingLeaseUntil).toBeDefined();
    // Recovery cannot steal a live lease.
    await expect(
      fixture.controller.recoverUnprocessedEvents(),
    ).resolves.toEqual({ processed: 0, deferred: 1 });
    expect(fixture.payments.reconcile).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(PAYMENT_WEBHOOK_PROCESSING_LEASE_MS);
    await expect(
      fixture.controller.recoverUnprocessedEvents(),
    ).resolves.toEqual({ processed: 1, deferred: 0 });
    expect(event.processed).toBe(true);
    expect(fixture.payments.reconcile).toHaveBeenCalledTimes(2);
    // A worker returning after its lease expired cannot alter the new marker.
    complete({ state: PaymentAttemptState.COMPLETED });
    await jest.advanceTimersByTimeAsync(0);
    expect(event.processed).toBe(true);
    expect(event.processingOwner).toBeUndefined();
  });
  it('concurrent duplicate delivery shares one processing claim', async () => {
    let complete!: (value: { state: PaymentAttemptState }) => void;
    fixture.payments.reconcile.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const first = fixture.controller.webhook(req());
    await jest.advanceTimersByTimeAsync(0);
    await expect(fixture.controller.webhook(req())).resolves.toEqual({
      received: true,
    });
    expect(fixture.rows.size).toBe(1);
    expect(fixture.payments.reconcile).toHaveBeenCalledTimes(1);
    complete({ state: PaymentAttemptState.COMPLETED });
    await expect(first).resolves.toEqual({ received: true });
  });
  it('does not acknowledge a receipt whose storage exceeds the budget', async () => {
    fixture.events.create.mockImplementationOnce(
      () => new Promise(() => undefined),
    );
    const delivery = fixture.controller
      .webhook(req())
      .catch((error: unknown) => error);
    await jest.advanceTimersByTimeAsync(PAYMENT_WEBHOOK_ACK_BUDGET_MS);
    const error = await delivery;
    expect(error).toBeInstanceOf(ApplicationException);
    expect(error).toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_WEBHOOK_STORE_FAILED,
    });
    expect((error as ApplicationException).getStatus()).toBe(503);
    expect(fixture.payments.reconcile).not.toHaveBeenCalled();
  });
  it('records a late rejection without leaking its contents or an unhandled rejection', async () => {
    let reject!: (reason: Error) => void;
    fixture.payments.reconcile.mockImplementationOnce(
      () =>
        new Promise((_resolve, rejectTask) => {
          reject = rejectTask;
        }),
    );
    const delivery = fixture.controller.webhook(req());
    await jest.advanceTimersByTimeAsync(PAYMENT_WEBHOOK_ACK_BUDGET_MS);
    await expect(delivery).resolves.toEqual({ received: true });
    reject(new Error('private-guest-token private-oauth-token'));
    await jest.advanceTimersByTimeAsync(0);
    const event = [...fixture.rows.values()][0];
    expect(event).toBeDefined();
    if (!event) throw new Error('Expected stored webhook event');
    expect(event).toMatchObject({
      processed: false,
      processingError: ERROR_CODES.PAYMENT_WEBHOOK_PROCESSING_FAILED,
    });
    expect(event.processingLeaseUntil).toBeUndefined();
    await expect(
      fixture.controller.recoverUnprocessedEvents(),
    ).resolves.toEqual({ processed: 1, deferred: 0 });
  });
  it('replays interrupted completion when the receipt marker fails', async () => {
    fixture.events.markProcessed.mockRejectedValueOnce(
      new Error('marker unavailable'),
    );
    await expect(fixture.controller.webhook(req())).resolves.toEqual({
      received: true,
    });
    expect([...fixture.rows.values()][0]?.processed).toBe(false);
    await expect(
      fixture.controller.recoverUnprocessedEvents(),
    ).resolves.toEqual({ processed: 1, deferred: 0 });
    expect(fixture.payments.reconcile).toHaveBeenCalledTimes(2);
  });
  it('tolerates marker release failure and recovers after lease expiry', async () => {
    fixture.payments.reconcile.mockRejectedValueOnce(
      new Error('provider timeout'),
    );
    fixture.events.recordProcessingError.mockRejectedValueOnce(
      new Error('storage unavailable'),
    );
    await expect(fixture.controller.webhook(req())).resolves.toEqual({
      received: true,
    });
    expect([...fixture.rows.values()][0]?.processingLeaseUntil).toBeDefined();
    await jest.advanceTimersByTimeAsync(
      PAYMENT_WEBHOOK_PROCESSING_LEASE_MS + 1,
    );
    await expect(
      fixture.controller.recoverUnprocessedEvents(),
    ).resolves.toEqual({ processed: 1, deferred: 0 });
  });
  it('modifiedCount zero keeps an unacknowledged marker recoverable', async () => {
    fixture.events.markProcessed.mockResolvedValueOnce({ modifiedCount: 0 });
    await fixture.controller.webhook(req());
    expect([...fixture.rows.values()][0]?.processed).toBe(false);
    await expect(
      fixture.controller.recoverUnprocessedEvents(),
    ).resolves.toEqual({ processed: 1, deferred: 0 });
  });
  it('oldest-first recovery continues after an individual provider failure', async () => {
    for (let i = 0; i < 3; i++) {
      const body = {
        event: 'checkout.order.completed',
        payload: { merchantOrderId: TEST_MERCHANT_ID, sequence: i },
      };
      await fixture.events.create({
        event: body.event,
        payload: body.payload,
        signatureMode: fixture.phonepe.webhook.authMode,
        receivedAt: new Date(Date.now() - (3 - i) * 1000),
        dedupeKey: createHash('sha256')
          .update(JSON.stringify(body))
          .digest('hex'),
      });
    }
    fixture.payments.reconcile.mockRejectedValueOnce(new Error('timeout'));
    await expect(
      fixture.controller.recoverUnprocessedEvents(),
    ).resolves.toEqual({ processed: 2, deferred: 1 });
    expect([...fixture.rows.values()].map((row) => row.processed)).toEqual([
      false,
      true,
      true,
    ]);
    const ids = fixture.events.claimProcessing.mock.calls.map(
      (call) => call[0],
    );
    expect(ids).toEqual([...fixture.rows.values()].map((row) => row._id));
  });
  it('empty raw body cannot authenticate and never writes', async () => {
    const request = req();
    request.rawBody = Buffer.alloc(0);
    await expect(fixture.controller.webhook(request)).rejects.toMatchObject({
      errorCode: ERROR_CODES.WEBHOOK_SIGNATURE_INVALID,
    });
    expect(fixture.events.create).not.toHaveBeenCalled();
  });
  it('never falls back to parsed JSON even if the verifier is accidentally permissive', async () => {
    jest.spyOn(fixture.signatures, 'verify').mockReturnValue(true);
    const request = req();
    delete request.rawBody;
    await expect(fixture.controller.webhook(request)).rejects.toMatchObject({
      errorCode: ERROR_CODES.WEBHOOK_SIGNATURE_INVALID,
    });
    expect(fixture.events.create).not.toHaveBeenCalled();
  });
  it.each([
    'Authorization',
    'x-phonepe-checksum-key-id',
    'x-phonepe-checksum-signature',
  ])('rejects duplicate raw %s headers before writes', async (header) => {
    const request = req();
    request.rawHeaders = [header, 'first', header.toLowerCase(), 'second'];
    await expect(fixture.controller.webhook(request)).rejects.toMatchObject({
      errorCode: ERROR_CODES.WEBHOOK_SIGNATURE_INVALID,
    });
    expect(fixture.events.create).not.toHaveBeenCalled();
  });
});
