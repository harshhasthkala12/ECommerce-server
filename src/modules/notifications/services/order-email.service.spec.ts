import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Types } from 'mongoose';
import {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from '../../orders/enums/order-status.enum';
import type { Order } from '../../orders/schemas/order.schema';
import { EmailOutboxStatus, EmailOutboxType } from '../enums/email-outbox.enum';
import type { MailConfig, SendMailOptions } from '../interfaces/mail.interface';
import { EmailOutboxRepository } from '../repositories/email-outbox.repository';
import type { EmailOutbox } from '../schemas/email-outbox.schema';
import {
  ADMIN_EMAIL_SUBJECT,
  CUSTOMER_EMAIL_SUBJECT,
} from '../templates/order-email.template';
import {
  computeEmailRetryDelayMs,
  OrderEmailService,
} from './order-email.service';
import {
  MailDeliveryException,
  SmtpMailerService,
} from './smtp-mailer.service';

const AT = 1_800_000_000_000;

function makeOrder(overrides: Partial<Order> = {}): Order {
  const now = new Date(AT);
  return {
    _id: new Types.ObjectId(),
    orderNumber: 'ORD-20260918-AABBCCDDEEFF',
    accessTokenHash: 'hash',
    idempotencyKeyHash: 'idem',
    requestFingerprint: 'fp',
    customer: {
      customerName: 'Aarav Sharma',
      guestEmail: 'aarav@example.com',
      guestPhone: '+919876543210',
    },
    items: [
      {
        variantSnapshot: {
          sku: 'HHK-TEA-001',
          name: 'Handcrafted Kulhad',
          price: 599,
          attributes: { finish: 'Terracotta' },
        },
        quantity: 2,
        subtotal: 1198,
      },
    ],
    pricing: {
      currency: 'INR',
      subtotal: 1198,
      discount: 0,
      shippingFee: 0,
      grandTotal: 1198,
    },
    shipping: {
      fullName: 'Aarav Sharma',
      phone: '+919876543210',
      email: 'aarav@example.com',
      addressLine1: '10 Craft Street',
      city: 'Jaipur',
      state: 'RJ',
      postalCode: '302001',
      country: 'IN',
    },
    billing: {
      fullName: 'Aarav Sharma',
      phone: '+919876543210',
      email: 'aarav@example.com',
      addressLine1: '10 Craft Street',
      city: 'Jaipur',
      state: 'RJ',
      postalCode: '302001',
      country: 'IN',
    },
    payment: {
      method: PaymentMethod.COD,
      status: PaymentStatus.PENDING,
      onlineAmount: 0,
      codAmount: 1198,
    },
    status: OrderStatus.PENDING,
    timeline: [{ status: OrderStatus.PENDING, timestamp: now }],
    metadata: {},
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function createFixture(
  ordersList: Order[] = [makeOrder()],
  mailOverrides: Partial<MailConfig> = {},
) {
  const rows: EmailOutbox[] = [];
  const mailConfig: MailConfig = {
    smtp: {
      host: 'smtp.example.test',
      port: 465,
      secure: true,
      user: 'mailer@example.test',
      pass: 'super-secret-smtp-password',
    },
    fromName: 'Harsh Hasthkala',
    fromAddress: 'mailer@example.test',
    adminAccount: 'ops@example.test',
    siteUrl: 'https://harshhasthkala.com',
    maxAttempts: 5,
    leaseMs: 120_000,
    ...mailOverrides,
  };
  const config = new ConfigService({ mail: mailConfig });

  const outboxRepo = {
    ensureOrderConfirmation: jest.fn<
      Promise<EmailOutbox>,
      [Types.ObjectId, string, string, number, Date?]
    >((orderId, orderNumber, paymentMethod, maxAttempts, now = new Date()) => {
      const existing = rows.find(
        (row) =>
          row.orderId.equals(orderId) &&
          row.type === EmailOutboxType.ORDER_CONFIRMATION,
      );
      if (existing) return Promise.resolve({ ...existing });
      const created: EmailOutbox = {
        _id: new Types.ObjectId(),
        orderId,
        orderNumber,
        type: EmailOutboxType.ORDER_CONFIRMATION,
        paymentMethod,
        status: EmailOutboxStatus.PENDING,
        attempts: 0,
        maxAttempts,
        nextAttemptAt: now,
        createdAt: now,
        updatedAt: now,
      };
      rows.push(created);
      return Promise.resolve({ ...created });
    }),
    findByOrderIdAndType: jest.fn<
      Promise<EmailOutbox | null>,
      [Types.ObjectId, EmailOutboxType]
    >((orderId, type) => {
      const found = rows.find(
        (row) => row.orderId.equals(orderId) && row.type === type,
      );
      return Promise.resolve(found ? { ...found } : null);
    }),
    findDue: jest.fn<Promise<EmailOutbox[]>, [Date?, number?]>(
      (now = new Date(), limit = 50) => {
        const due = rows
          .filter(
            (row) =>
              ((row.status === EmailOutboxStatus.PENDING ||
                row.status === EmailOutboxStatus.RETRY) &&
                row.nextAttemptAt <= now &&
                (!row.leaseUntil || row.leaseUntil <= now)) ||
              (row.status === EmailOutboxStatus.PROCESSING &&
                row.leaseUntil !== undefined &&
                row.leaseUntil <= now),
          )
          .sort((a, b) => a.nextAttemptAt.getTime() - b.nextAttemptAt.getTime())
          .slice(0, limit)
          .map((row) => ({ ...row }));
        return Promise.resolve(due);
      },
    ),
    claimProcessing: jest.fn(
      (id: Types.ObjectId, owner: string, now: Date, leaseUntil: Date) => {
        const row = rows.find((item) => item._id.equals(id));
        if (!row) return Promise.resolve(null);
        const claimableIdle =
          (row.status === EmailOutboxStatus.PENDING ||
            row.status === EmailOutboxStatus.RETRY) &&
          row.nextAttemptAt <= now &&
          (!row.leaseUntil || row.leaseUntil <= now);
        const claimableStale =
          row.status === EmailOutboxStatus.PROCESSING &&
          row.leaseUntil !== undefined &&
          row.leaseUntil <= now;
        if (!claimableIdle && !claimableStale) return Promise.resolve(null);
        row.status = EmailOutboxStatus.PROCESSING;
        row.leaseOwner = owner;
        row.leaseUntil = leaseUntil;
        return Promise.resolve({ ...row });
      },
    ),
    markCustomerSent: jest.fn(
      (id: Types.ObjectId, owner: string, sentAt: Date) => {
        const row = rows.find(
          (item) =>
            item._id.equals(id) &&
            item.status === EmailOutboxStatus.PROCESSING &&
            item.leaseOwner === owner,
        );
        if (!row) return Promise.resolve({ modifiedCount: 0 });
        row.customerSentAt = sentAt;
        return Promise.resolve({ modifiedCount: 1 });
      },
    ),
    markAdminSent: jest.fn(
      (id: Types.ObjectId, owner: string, sentAt: Date) => {
        const row = rows.find(
          (item) =>
            item._id.equals(id) &&
            item.status === EmailOutboxStatus.PROCESSING &&
            item.leaseOwner === owner,
        );
        if (!row) return Promise.resolve({ modifiedCount: 0 });
        row.adminSentAt = sentAt;
        return Promise.resolve({ modifiedCount: 1 });
      },
    ),
    markSent: jest.fn((id: Types.ObjectId, owner: string, sentAt: Date) => {
      const row = rows.find(
        (item) =>
          item._id.equals(id) &&
          item.status === EmailOutboxStatus.PROCESSING &&
          item.leaseOwner === owner,
      );
      if (!row) return Promise.resolve({ modifiedCount: 0 });
      row.status = EmailOutboxStatus.SENT;
      row.sentAt = sentAt;
      delete row.leaseOwner;
      delete row.leaseUntil;
      delete row.lastErrorCode;
      return Promise.resolve({ modifiedCount: 1 });
    }),
    recordFailure: jest.fn(
      (
        id: Types.ObjectId,
        owner: string,
        attempts: number,
        status: EmailOutboxStatus.RETRY | EmailOutboxStatus.DEAD_LETTER,
        nextAttemptAt: Date,
        lastErrorCode: string,
      ) => {
        const row = rows.find(
          (item) =>
            item._id.equals(id) &&
            item.status === EmailOutboxStatus.PROCESSING &&
            item.leaseOwner === owner,
        );
        if (!row) return Promise.resolve({ modifiedCount: 0 });
        row.attempts = attempts;
        row.status = status;
        row.nextAttemptAt = nextAttemptAt;
        row.lastErrorCode = lastErrorCode;
        delete row.leaseOwner;
        delete row.leaseUntil;
        return Promise.resolve({ modifiedCount: 1 });
      },
    ),
  };

  const sentMessages: SendMailOptions[] = [];
  const mailer = {
    sendMail: jest.fn((options: SendMailOptions) => {
      sentMessages.push(options);
      return Promise.resolve();
    }),
  };

  const orderModel = {
    findOne: jest.fn((filter: { _id?: Types.ObjectId }) => ({
      lean: () => ({
        exec: () =>
          Promise.resolve(
            ordersList.find((o) => filter._id && o._id.equals(filter._id)) ??
              null,
          ),
      }),
    })),
  };

  const service = new OrderEmailService(
    outboxRepo as unknown as EmailOutboxRepository,
    mailer as unknown as SmtpMailerService,
    config,
    orderModel as never,
  );

  return {
    rows,
    sentMessages,
    mailer,
    outboxRepo,
    service,
    ordersList,
    config,
  };
}

describe('OrderEmailService outbox delivery, idempotency, and retries', () => {
  let logSpy: jest.SpiedFunction<Logger['log']>;
  let warnSpy: jest.SpiedFunction<Logger['warn']>;

  beforeEach(() => {
    jest.useFakeTimers({ now: AT });
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('sends customer and admin COD confirmation emails once and marks sent only after SMTP resolves', async () => {
    const order = makeOrder();
    const f = createFixture([order]);

    let resolveCustomer!: () => void;
    let notifyCustomerStarted!: () => void;
    const customerStarted = new Promise<void>((resolve) => {
      notifyCustomerStarted = resolve;
    });
    f.mailer.sendMail.mockImplementationOnce(
      (options: SendMailOptions) =>
        new Promise<void>((resolve) => {
          f.sentMessages.push(options);
          resolveCustomer = resolve;
          notifyCustomerStarted();
        }),
    );

    const pending = f.service.enqueueAndDispatchOrderConfirmation(order);
    await customerStarted;

    expect(f.rows).toHaveLength(1);
    expect(f.rows[0]?.status).toBe(EmailOutboxStatus.PROCESSING);
    expect(f.rows[0]?.sentAt).toBeUndefined();
    expect(f.rows[0]?.customerSentAt).toBeUndefined();

    resolveCustomer();
    await pending;

    expect(f.sentMessages).toHaveLength(2);
    expect(f.sentMessages[0]).toMatchObject({
      to: 'aarav@example.com',
      subject: CUSTOMER_EMAIL_SUBJECT,
    });
    expect(f.sentMessages[1]).toMatchObject({
      to: 'ops@example.test',
      subject: ADMIN_EMAIL_SUBJECT,
    });
    expect(f.rows[0]).toMatchObject({
      status: EmailOutboxStatus.SENT,
      attempts: 0,
    });
    expect(f.rows[0]?.customerSentAt).toBeInstanceOf(Date);
    expect(f.rows[0]?.adminSentAt).toBeInstanceOf(Date);
    expect(f.rows[0]?.sentAt).toBeInstanceOf(Date);
  });

  it('prevents duplicate emails when concurrent workers race on the same order', async () => {
    const order = makeOrder({
      payment: {
        method: PaymentMethod.UPI,
        status: PaymentStatus.PAID,
        onlineAmount: 1198,
        codAmount: 0,
      },
      status: OrderStatus.CONFIRMED,
    });
    const f = createFixture([order]);

    let releaseFirstMail!: () => void;
    let notifyFirstMailStarted!: () => void;
    const firstMailStarted = new Promise<void>((resolve) => {
      notifyFirstMailStarted = resolve;
    });
    f.mailer.sendMail.mockImplementationOnce(
      (options: SendMailOptions) =>
        new Promise<void>((resolve) => {
          f.sentMessages.push(options);
          releaseFirstMail = resolve;
          notifyFirstMailStarted();
        }),
    );

    const first = f.service.enqueueAndDispatchByOrderId(order._id);
    await firstMailStarted;

    // Concurrent second caller arrives while first holds lease
    await f.service.enqueueAndDispatchByOrderId(order._id);
    expect(f.rows).toHaveLength(1);
    expect(f.outboxRepo.markSent).not.toHaveBeenCalled();

    releaseFirstMail();
    await first;

    // Third caller after delivery completion
    await f.service.enqueueAndDispatchByOrderId(order._id);

    expect(f.sentMessages).toHaveLength(2);
    expect(f.rows[0]?.status).toBe(EmailOutboxStatus.SENT);
  });

  it('does not mark sent when SMTP fails and schedules exponential backoff retry without resending customer email', async () => {
    const order = makeOrder();
    const f = createFixture([order]);

    // Attempt 1: customer succeeds, admin fails
    f.mailer.sendMail
      .mockImplementationOnce((options: SendMailOptions) => {
        f.sentMessages.push(options);
        return Promise.resolve();
      })
      .mockRejectedValueOnce(
        new MailDeliveryException('SMTP_CONNECTION_FAILED', 'network down'),
      );

    await f.service.enqueueAndDispatchOrderConfirmation(order);

    const row = f.rows[0]!;
    expect(row.status).toBe(EmailOutboxStatus.RETRY);
    expect(row.attempts).toBe(1);
    expect(row.customerSentAt).toBeInstanceOf(Date);
    expect(row.adminSentAt).toBeUndefined();
    expect(row.sentAt).toBeUndefined();
    expect(row.lastErrorCode).toBe('SMTP_CONNECTION_FAILED');
    expect(row.nextAttemptAt.getTime()).toBe(AT + computeEmailRetryDelayMs(1));

    // Before backoff window expires, processDue skips it
    const earlySweep = await f.service.processDue(50, new Date(AT + 10_000));
    expect(earlySweep).toEqual({ examined: 0, sent: 0, failed: 0, skipped: 0 });
    expect(f.sentMessages).toHaveLength(1);

    // After backoff expires, processDue retries ONLY admin email
    const retryAt = new Date(AT + computeEmailRetryDelayMs(1));
    const retrySweep = await f.service.processDue(50, retryAt);
    expect(retrySweep).toEqual({ examined: 1, sent: 1, failed: 0, skipped: 0 });
    expect(f.sentMessages).toHaveLength(2);
    expect(f.sentMessages[1]?.to).toBe('ops@example.test');
    expect(row.status).toBe(EmailOutboxStatus.SENT);
    expect(row.sentAt).toBeInstanceOf(Date);
  });

  it('transitions to dead_letter with capped exponential backoff after maxAttempts failures', async () => {
    const order = makeOrder();
    const f = createFixture([order], { maxAttempts: 3 });
    f.mailer.sendMail.mockRejectedValue(
      new MailDeliveryException('SMTP_AUTH_FAILED', 'bad auth'),
    );

    await f.service.enqueueAndDispatchOrderConfirmation(order, new Date(AT));
    expect(f.rows[0]?.status).toBe(EmailOutboxStatus.RETRY);
    expect(f.rows[0]?.attempts).toBe(1);
    expect(f.rows[0]?.nextAttemptAt.getTime()).toBe(AT + 60_000);

    await f.service.processDue(50, new Date(AT + 60_000));
    expect(f.rows[0]?.status).toBe(EmailOutboxStatus.RETRY);
    expect(f.rows[0]?.attempts).toBe(2);
    expect(f.rows[0]?.nextAttemptAt.getTime()).toBe(AT + 60_000 + 120_000);

    await f.service.processDue(50, new Date(AT + 60_000 + 120_000));
    expect(f.rows[0]?.status).toBe(EmailOutboxStatus.DEAD_LETTER);
    expect(f.rows[0]?.attempts).toBe(3);
    expect(f.rows[0]?.sentAt).toBeUndefined();
    expect(f.rows[0]?.lastErrorCode).toBe('SMTP_AUTH_FAILED');

    expect(computeEmailRetryDelayMs(1)).toBe(60_000);
    expect(computeEmailRetryDelayMs(2)).toBe(120_000);
    expect(computeEmailRetryDelayMs(10)).toBe(3_600_000);
  });

  it('refuses to send confirmation emails for unconfirmed, failed, pending, or cancelled online orders', async () => {
    const cases: Array<Pick<Order, 'status' | 'payment'>> = [
      {
        status: OrderStatus.PENDING,
        payment: { method: PaymentMethod.UPI, status: PaymentStatus.PENDING },
      },
      {
        status: OrderStatus.FAILED,
        payment: { method: PaymentMethod.UPI, status: PaymentStatus.FAILED },
      },
      {
        status: OrderStatus.CANCELLED,
        payment: {
          method: PaymentMethod.PARTIAL_COD,
          status: PaymentStatus.PENDING,
        },
      },
    ];

    for (const variant of cases) {
      const order = makeOrder(variant);
      const f = createFixture([order]);

      await f.service.enqueueAndDispatchByOrderId(order._id);
      expect(f.rows).toHaveLength(0);
      expect(f.mailer.sendMail).not.toHaveBeenCalled();

      // Even if someone forcibly inserts an outbox item, dispatcher blocks unconfirmed online orders
      const forced = await f.service.enqueueOrderConfirmation(
        order._id,
        order.orderNumber,
        order.payment.method,
      );
      const outcome = await f.service.dispatchOutboxEntry(forced._id);
      expect(outcome).toBe('retry');
      expect(f.mailer.sendMail).not.toHaveBeenCalled();
      expect(f.rows[0]?.lastErrorCode).toBe('ORDER_NOT_ELIGIBLE');
    }
  });

  it('delivers admin email and completes cleanly when customer did not provide an email address', async () => {
    const order = makeOrder({
      customer: {
        customerName: 'Guest Phone Only',
        guestPhone: '+919876543210',
      },
      shipping: {
        fullName: 'Guest Phone Only',
        phone: '+919876543210',
        addressLine1: '10 Craft Street',
        city: 'Jaipur',
        state: 'RJ',
        postalCode: '302001',
        country: 'IN',
      },
      billing: {
        fullName: 'Guest Phone Only',
        phone: '+919876543210',
        addressLine1: '10 Craft Street',
        city: 'Jaipur',
        state: 'RJ',
        postalCode: '302001',
        country: 'IN',
      },
    });
    const f = createFixture([order]);

    await f.service.enqueueAndDispatchOrderConfirmation(order);

    expect(f.sentMessages).toHaveLength(1);
    expect(f.sentMessages[0]?.to).toBe('ops@example.test');
    expect(f.rows[0]?.status).toBe(EmailOutboxStatus.SENT);
    expect(f.rows[0]?.sentAt).toBeInstanceOf(Date);
  });

  it('recovers stale expired processing leases in processDue and never logs secrets or customer PII', async () => {
    const order = makeOrder();
    const f = createFixture([order]);
    const entry = await f.service.enqueueOrderConfirmation(
      order._id,
      order.orderNumber,
      order.payment.method,
      new Date(AT),
    );
    f.rows[0]!.status = EmailOutboxStatus.PROCESSING;
    f.rows[0]!.leaseOwner = 'crashed-worker';
    f.rows[0]!.leaseUntil = new Date(AT + 5_000);

    // Still within active lease -> skipped
    const activeSweep = await f.service.processDue(10, new Date(AT + 1_000));
    expect(activeSweep).toEqual({
      examined: 0,
      sent: 0,
      failed: 0,
      skipped: 0,
    });

    // After lease expires -> recovered and delivered
    const recovered = await f.service.processDue(10, new Date(AT + 6_000));
    expect(recovered).toEqual({ examined: 1, sent: 1, failed: 0, skipped: 0 });
    expect(f.rows[0]?.status).toBe(EmailOutboxStatus.SENT);
    expect(entry._id).toEqual(f.rows[0]?._id);

    const serializedLogs = JSON.stringify([
      ...logSpy.mock.calls,
      ...warnSpy.mock.calls,
    ]);
    expect(serializedLogs).not.toContain('super-secret-smtp-password');
    expect(serializedLogs).not.toContain('mailer@example.test');
    expect(serializedLogs).not.toContain('aarav@example.com');
    expect(serializedLogs).not.toContain('+919876543210');
  });
});
