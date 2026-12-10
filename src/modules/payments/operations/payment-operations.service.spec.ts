import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PhonePeWebhookController } from '../controllers/phonepe-webhook.controller';
import { webhookFixture } from '../controllers/payment-http.fixture';
import { PaymentService } from '../payment.service';
import { PhonePeSignatureService } from '../phonepe-signature.service';
import { PaymentRepository } from '../repositories/payment.repository';
import { WebhookEventRepository } from '../repositories/webhook-event.repository';
import { ConfigService } from '@nestjs/config';
import type { EmailSweepResult } from '../../notifications/interfaces/mail.interface';
import { OrderEmailService } from '../../notifications/services/order-email.service';
import { PaymentOperationsService } from './payment-operations.service';
import { ApplicationException } from '../../../common/exceptions/application.exception';
import { PaymentAttemptState } from '../enums/payment-attempt-state.enum';
import type { Payment } from '../schemas/payment.schema';
import { Types } from 'mongoose';

describe('Internal payment maintenance entry point', () => {
  let log: jest.SpiedFunction<Logger['log']>;
  let warn: jest.SpiedFunction<Logger['warn']>;
  const attempts = { examined: 2, succeeded: 1, failed: 1 };
  const receipts = { processed: 2, deferred: 0 };
  function setup() {
    const payments = {
      reconcilePendingAttempts: jest.fn().mockResolvedValue(attempts),
    };
    const events = {
      recoverUnprocessedEvents: jest.fn().mockResolvedValue(receipts),
    };
    const modules = { get: jest.fn().mockReturnValue(events) };
    return {
      payments,
      events,
      modules,
      service: new PaymentOperationsService(
        payments as never,
        modules as never,
      ),
    };
  }
  beforeEach(() => {
    log = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());
  it('logs each sweep candidate even when an initial lookup fails and continues oldest first', async () => {
    const oldest = {
      _id: new Types.ObjectId(),
      merchantOrderId: 'oldest',
      orderNumber: 'old-order',
      attempt: 1,
      state: PaymentAttemptState.PENDING,
      createdAt: new Date(1000),
    } as Payment;
    const newer = {
      ...oldest,
      _id: new Types.ObjectId(),
      merchantOrderId: 'newer',
      createdAt: new Date(2000),
    };
    const service = new PaymentService(
      new ConfigService({ phonepe: {} }),
      {} as never,
      {
        findRecoveryCandidates: jest.fn().mockResolvedValue([newer, oldest]),
      } as never,
      {} as never,
    );
    const reconcile = jest
      .spyOn(service, 'reconcile')
      .mockRejectedValueOnce(new Error('removed'))
      .mockResolvedValueOnce(newer);
    await expect(service.reconcilePendingAttempts()).resolves.toEqual({
      examined: 2,
      succeeded: 1,
      failed: 1,
    });
    expect(reconcile.mock.calls.map((call) => call[0])).toEqual([
      'oldest',
      'newer',
    ]);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'reconcile.sweep.attempt',
        merchantOrderId: 'oldest',
        outcome: 'failed',
        path: 'sweep',
      }),
    );
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'reconcile.sweep.attempt',
        merchantOrderId: 'newer',
        outcome: 'succeeded',
        path: 'sweep',
      }),
    );
  });
  it('does not log arbitrary exception codes or native messages during reconciliation', async () => {
    const payment = {
      merchantOrderId: 'saved-order-1',
      orderNumber: 'saved-order',
      attempt: 1,
      state: PaymentAttemptState.PENDING,
    } as Payment;
    const service = new PaymentService(
      new ConfigService({ phonepe: {} }),
      {} as never,
      { findByMerchantOrderId: jest.fn().mockResolvedValue(payment) } as never,
      {
        getOrderStatus: jest
          .fn()
          .mockRejectedValue(
            new ApplicationException('private-message', 'private-guest-secret'),
          ),
      } as never,
    );
    await expect(
      service.reconcile(payment.merchantOrderId, 'sweep'),
    ).rejects.toBeInstanceOf(ApplicationException);
    const logged = JSON.stringify({
      warn: warn.mock.calls as unknown,
      log: log.mock.calls as unknown,
    });
    expect(logged).not.toMatch(/private-message|private-guest-secret/);
    expect(logged).toContain('PAYMENT_OPERATION_FAILED');
  });
  it('reuses both recovery engines with bounded defaults', async () => {
    const { service, payments, events, modules } = setup();
    await expect(service.runBatch()).resolves.toEqual({
      attempts,
      webhooks: receipts,
      failedStages: [],
      durationMs: expect.any(Number) as unknown,
    });
    expect(payments.reconcilePendingAttempts).toHaveBeenCalledWith(300000, 50);
    expect(events.recoverUnprocessedEvents).toHaveBeenCalledWith(
      expect.any(Date),
      50,
    );
    expect(modules.get).toHaveBeenCalledWith(PhonePeWebhookController, {
      strict: false,
    });
  });
  it('passes explicit maintenance limits and age', async () => {
    const { service, payments, events } = setup();
    await service.runBatch({ limit: 10, olderThanMs: 0 });
    expect(payments.reconcilePendingAttempts).toHaveBeenCalledWith(0, 10);
    expect(events.recoverUnprocessedEvents).toHaveBeenCalledWith(
      expect.any(Date),
      10,
    );
  });
  it('shares one per-process flight and permits another after completion', async () => {
    const { service, payments } = setup();
    let finish!: (value: typeof attempts) => void;
    payments.reconcilePendingAttempts.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const first = service.runBatch();
    const second = service.runBatch();
    expect(second).toBe(first);
    expect(payments.reconcilePendingAttempts).toHaveBeenCalledTimes(1);
    finish(attempts);
    await first;
    await service.runBatch();
    expect(payments.reconcilePendingAttempts).toHaveBeenCalledTimes(2);
  });
  it('continues receipt recovery after attempt stage failure and hides error contents', async () => {
    const { service, payments, events } = setup();
    payments.reconcilePendingAttempts.mockRejectedValueOnce(
      new Error('oauth-token guest-token webhook-secret credentials'),
    );
    const result = await service.runBatch();
    expect(result.failedStages).toEqual(['attempts']);
    expect(events.recoverUnprocessedEvents).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(result)).not.toMatch(
      /oauth-token|guest-token|webhook-secret|credentials/,
    );
  });
  it('reports receipt-stage failure without losing attempt results', async () => {
    const { service, events } = setup();
    events.recoverUnprocessedEvents.mockRejectedValueOnce(new Error('private'));
    await expect(service.runBatch()).resolves.toMatchObject({
      attempts,
      failedStages: ['webhooks'],
    });
  });
  it.each([
    { limit: 0 },
    { limit: 1001 },
    { limit: 1.5 },
    { olderThanMs: -1 },
    { olderThanMs: Infinity },
  ])('rejects invalid batch options before any work: %j', (options) => {
    const { service, payments, events } = setup();
    expect(() => service.runBatch(options)).toThrow(
      'Invalid reconciliation batch parameters',
    );
    expect(payments.reconcilePendingAttempts).not.toHaveBeenCalled();
    expect(events.recoverUnprocessedEvents).not.toHaveBeenCalled();
  });
  it('resolves the actual registered controller through Nest ModuleRef without HTTP listening', async () => {
    const fixture = webhookFixture();
    const payments = {
      reconcilePendingAttempts: jest
        .fn()
        .mockResolvedValue({ examined: 0, succeeded: 0, failed: 0 }),
    };
    const context = await Test.createTestingModule({
      controllers: [PhonePeWebhookController],
      providers: [
        PaymentOperationsService,
        { provide: PaymentService, useValue: payments },
        { provide: ConfigService, useValue: fixture.config },
        { provide: PhonePeSignatureService, useValue: fixture.signatures },
        { provide: PaymentRepository, useValue: fixture.attempts },
        { provide: WebhookEventRepository, useValue: fixture.events },
      ],
    }).compile();
    try {
      await context.init();
      await expect(
        context.get(PaymentOperationsService).runBatch(),
      ).resolves.toMatchObject({
        webhooks: { processed: 0, deferred: 0 },
        failedStages: [],
      });
    } finally {
      await context.close();
    }
  });

  it('sweeps due confirmation email retries alongside attempts and webhooks without failing on email error', async () => {
    const emailSweep: EmailSweepResult = {
      examined: 3,
      sent: 2,
      failed: 1,
      skipped: 0,
    };
    const payments = {
      reconcilePendingAttempts: jest.fn().mockResolvedValue(attempts),
    };
    const webhooks = {
      recoverUnprocessedEvents: jest.fn().mockResolvedValue(receipts),
    };
    const modules = { get: jest.fn().mockReturnValue(webhooks) };
    const orderEmails = {
      processDue: jest.fn().mockResolvedValue(emailSweep),
    };
    const service = new PaymentOperationsService(
      payments as never,
      modules as never,
      orderEmails as unknown as OrderEmailService,
    );

    await expect(service.runBatch({ limit: 15 })).resolves.toMatchObject({
      attempts,
      webhooks: receipts,
      emails: emailSweep,
      failedStages: [],
    });
    expect(orderEmails.processDue).toHaveBeenCalledWith(15);

    orderEmails.processDue.mockRejectedValueOnce(new Error('smtp offline'));
    await expect(service.runBatch()).resolves.toMatchObject({
      attempts,
      webhooks: receipts,
      failedStages: ['emails'],
    });
  });
});
