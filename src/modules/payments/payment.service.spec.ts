import { HttpStatus, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { model, Types } from 'mongoose';
import { ApplicationException } from '../../common/exceptions/application.exception';
import { ERROR_CODES } from '../../common/constants/error-codes.constant';
import {
  LEGACY_PHONEPE_PAYMENT_METHOD,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from '../orders/enums/order-status.enum';
import { OrderRepository } from '../orders/repositories/order.repository';
import { OrderAccessService } from '../orders/services/order-access.service';
import { OrderService } from '../orders/services/order.service';
import { calculateOrderPaymentAmounts } from '../orders/utils/order-payment.util';
import type { Order } from '../orders/schemas/order.schema';
import { OrderMapper } from '../orders/mappers/order.mapper';
import {
  EmailOutboxStatus,
  EmailOutboxType,
} from '../notifications/enums/email-outbox.enum';
import type { SendMailOptions } from '../notifications/interfaces/mail.interface';
import { EmailOutboxRepository } from '../notifications/repositories/email-outbox.repository';
import type { EmailOutbox } from '../notifications/schemas/email-outbox.schema';
import { OrderEmailService } from '../notifications/services/order-email.service';
import { SmtpMailerService } from '../notifications/services/smtp-mailer.service';
import { PaymentService } from './payment.service';
import { PaymentAttemptState as State } from './enums/payment-attempt-state.enum';
import type { NewPaymentAttempt } from './interfaces/payment.interface';
import type {
  PhonePeCreatePaymentRequest,
  PhonePeCreatePaymentResponse,
  PhonePeOrderStatusResponse,
} from './interfaces/phonepe.interface';
import { PaymentRepository } from './repositories/payment.repository';
import { Payment, PaymentSchema } from './schemas/payment.schema';

// Small in-memory Mongo model doubles exercise the actual repository predicates.
// They are not evidence of deployed indexes or real MongoDB transaction behavior.
const PaymentModel = model<Payment>('OrchestrationPaymentTest', PaymentSchema);
const at = 1_800_000_000_000;
type Fields = Record<string, unknown>;
function field(row: object, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>(
      (value, key) =>
        value && typeof value === 'object' ? (value as Fields)[key] : undefined,
      row,
    );
}
function equal(a: unknown, b: unknown): boolean {
  if (a instanceof Types.ObjectId && b instanceof Types.ObjectId)
    return a.equals(b);
  if (a instanceof Date && b instanceof Date)
    return a.getTime() === b.getTime();
  return a === b;
}
function matches(row: object, filter: Fields): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or')
      return (expected as Fields[]).some((part) => matches(row, part));
    const actual = field(row, key);
    if (
      expected &&
      typeof expected === 'object' &&
      !(expected instanceof Date) &&
      !(expected instanceof Types.ObjectId)
    ) {
      const predicate = expected as Fields;
      if ('$in' in predicate)
        return (predicate.$in as unknown[]).some((item) => equal(actual, item));
      if ('$ne' in predicate) return !equal(actual, predicate.$ne);
      if ('$exists' in predicate)
        return (actual !== undefined) === predicate.$exists;
      if ('$lte' in predicate)
        return (
          actual instanceof Date &&
          predicate.$lte instanceof Date &&
          actual <= predicate.$lte
        );
      if ('$gt' in predicate)
        return (
          actual instanceof Date &&
          predicate.$gt instanceof Date &&
          actual > predicate.$gt
        );
    }
    return equal(actual, expected);
  });
}
function set(row: object, path: string, value: unknown, remove = false): void {
  const parts = path.split('.');
  let target = row as Fields;
  for (const part of parts.slice(0, -1)) target = target[part] as Fields;
  const last = parts.at(-1)!;
  if (remove) delete target[last];
  else target[last] = value;
}
function update<T extends object>(rows: T[], filter: Fields, mutation: Fields) {
  const row = rows.find((item) => matches(item, filter));
  if (!row) return { matchedCount: 0, modifiedCount: 0 };
  for (const [path, value] of Object.entries((mutation.$set ?? {}) as Fields))
    set(row, path, value);
  for (const path of Object.keys(mutation.$unset ?? {}))
    set(row, path, undefined, true);
  for (const [path, value] of Object.entries((mutation.$push ?? {}) as Fields))
    (field(row, path) as unknown[]).push(value);
  return { matchedCount: 1, modifiedCount: 1 };
}
interface TestQuery<T> {
  select: (projection: string) => TestQuery<T>;
  sort: (sort: Fields) => TestQuery<T>;
  limit: (limit: number) => TestQuery<T>;
  lean: () => TestQuery<T>;
  exec: () => Promise<T | null | T[]>;
}
function query<T extends object>(
  rows: T[],
  filter: Fields,
  single = true,
): TestQuery<T> {
  let sort: Fields = {};
  let limit = Infinity;
  let token = false;
  const chain: TestQuery<T> = {
    select: jest.fn((projection: string): TestQuery<T> => {
      token = projection.includes('+tokenUrl');
      return chain;
    }),
    sort: jest.fn((value: Fields): TestQuery<T> => {
      sort = value;
      return chain;
    }),
    limit: jest.fn((value: number): TestQuery<T> => {
      limit = value;
      return chain;
    }),
    lean: jest.fn((): TestQuery<T> => chain),
    exec: jest.fn((): Promise<T | null | T[]> => {
      const found = rows
        .filter((row) => matches(row, filter))
        .sort((a, b) => {
          for (const [key, direction] of Object.entries(sort)) {
            const left = field(a, key);
            const right = field(b, key);
            const difference =
              left instanceof Date && right instanceof Date
                ? left.getTime() - right.getTime()
                : typeof left === 'number' && typeof right === 'number'
                  ? left - right
                  : 0;
            if (difference) return difference * Number(direction);
          }
          return 0;
        })
        .slice(0, limit)
        .map((row) => {
          const snapshot = { ...row };
          if ('payment' in row)
            Object.assign(snapshot, {
              payment: { ...(row.payment as object) },
            });
          if (!token && 'tokenUrl' in snapshot) delete snapshot.tokenUrl;
          return snapshot;
        });
      return Promise.resolve(single ? (found[0] ?? null) : found);
    }),
  };
  return chain;
}
const canonical = (
  id: string,
  state = 'COMPLETED',
  amount = 63900,
): PhonePeOrderStatusResponse => ({
  orderId: `provider-${id}`,
  state,
  amount,
  expireAt: at + 900000,
  paymentDetails:
    state === 'COMPLETED'
      ? [
          {
            state,
            transactionId: `tx-${id}`,
            amount,
            paymentMode: 'UPI_INTENT',
            rail: { utr: 'test-utr' },
          },
        ]
      : [],
});
function fixture(maxAttempts = 5) {
  const config = new ConfigService({
    orderAccessSecret: 'synthetic-order-secret-not-for-production',
    phonepe: {
      maxAttempts,
      redirectUrlBase: 'https://shop.example.test/status?source=checkout',
      paymentExpirySeconds: 900,
    },
  });
  const access = new OrderAccessService(config);
  const token = access.derive('fixture');
  const orderRows: Order[] = [];
  const paymentRows: Payment[] = [];
  const addOrder = (): Order => {
    const order = {
      _id: new Types.ObjectId(),
      orderNumber: `ORD-20260918-${(orderRows.length + 1).toString(16).padStart(12, '0').toUpperCase()}`,
      accessTokenHash: access.hash(token),
      status: OrderStatus.PENDING,
      payment: {
        method: PaymentMethod.UPI,
        status: PaymentStatus.PENDING,
        onlineAmount: 639,
        codAmount: 0,
      },
      pricing: {
        currency: 'INR',
        subtotal: 599,
        shippingFee: 40,
        discount: 0,
        grandTotal: 639,
      },
      timeline: [{ status: OrderStatus.PENDING, timestamp: new Date(at) }],
      items: [],
    } as unknown as Order;
    orderRows.push(order);
    return order;
  };
  const order = addOrder();
  const orderModel = {
    findOne: jest.fn((filter: Fields) => query(orderRows, filter)),
    updateOne: jest.fn((filter: Fields, mutation: Fields) => ({
      exec: () => Promise.resolve(update(orderRows, filter, mutation)),
    })),
  };
  const paymentModel = {
    findOne: jest.fn((filter: Fields) => query(paymentRows, filter)),
    find: jest.fn((filter: Fields) => query(paymentRows, filter, false)),
    updateOne: jest.fn((filter: Fields, mutation: Fields) => ({
      exec: () => Promise.resolve(update(paymentRows, filter, mutation)),
    })),
    create: jest.fn(async (input: NewPaymentAttempt) => {
      if (
        paymentRows.some(
          (row) =>
            row.merchantOrderId === input.merchantOrderId ||
            (row.orderId.equals(input.orderId) &&
              (row.active || row.attempt === input.attempt)),
        )
      ) {
        throw Object.assign(new Error('duplicate reservation'), {
          code: 11000,
        });
      }
      const document = new PaymentModel(input);
      await document.validate();
      // Validate could yield: enforce uniqueness again at the atomic insertion point.
      if (
        paymentRows.some(
          (row) => row.orderId.equals(input.orderId) && row.active,
        )
      )
        throw Object.assign(new Error('active conflict'), { code: 11000 });
      const row = document.toObject<Payment>();
      row.createdAt = new Date(at);
      row.updatedAt = new Date(at);
      paymentRows.push(row);
      return document;
    }),
  };
  const orderRepository = new OrderRepository(orderModel as never);
  const orders = new OrderService(
    orderRepository,
    access,
    {} as never,
    {} as never,
    {} as never,
  );
  const payments = new PaymentRepository(paymentModel as never);
  const client = {
    createPayment: jest
      .fn<
        Promise<PhonePeCreatePaymentResponse>,
        [PhonePeCreatePaymentRequest]
      >()
      .mockImplementation((input) =>
        Promise.resolve({
          orderId: `provider-${input.merchantOrderId}`,
          state: 'PENDING',
          expireAt: at + 900000,
          redirectUrl: `https://checkout.example.test/${input.merchantOrderId}`,
        }),
      ),
    getOrderStatus: jest
      .fn<Promise<PhonePeOrderStatusResponse>, [string, boolean?]>()
      .mockImplementation((id) => Promise.resolve(canonical(id))),
  };
  const service = () =>
    new PaymentService(config, orders, payments, client as never);
  const seed = (
    target = order,
    state = State.PENDING,
    age = 600000,
  ): Payment => {
    const row = new PaymentModel({
      orderId: target._id,
      orderNumber: target.orderNumber,
      merchantOrderId: `${target.orderNumber}-1`,
      attempt: 1,
      amount: 63900,
    }).toObject<Payment>();
    row.state = state;
    row.createdAt = new Date(at - age);
    row.updatedAt = row.createdAt;
    if (state !== State.CREATED) {
      row.phonepeOrderId = `provider-${row.merchantOrderId}`;
      row.expireAt = new Date(at + 900000);
    }
    target.payment.merchantOrderId = row.merchantOrderId;
    paymentRows.push(row);
    return row;
  };
  return {
    service: service(),
    freshService: service,
    order,
    addOrder,
    orderRows,
    paymentRows,
    orderRepository,
    orderModel,
    payments,
    paymentModel,
    client,
    seed,
    token,
    access,
  };
}

describe('PaymentService orchestration and durable recovery', () => {
  let log: jest.SpiedFunction<Logger['log']>;
  let warn: jest.SpiedFunction<Logger['warn']>;
  beforeEach(() => {
    jest.useFakeTimers({ now: at });
    log = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('reserves a new attempt and immediately persists checkout identity/expiry using saved rupee total', async () => {
    const f = fixture();
    const result = await f.service.initiate(f.order.orderNumber, f.token);
    expect(result).toMatchObject({
      amount: 63900,
      attempt: 1,
      state: State.PENDING,
    });
    expect(typeof result.tokenUrl).toBe('string');
    expect(f.paymentRows[0]).toMatchObject({
      merchantOrderId: `${f.order.orderNumber}-1`,
      phonepeOrderId: `provider-${f.order.orderNumber}-1`,
      dispatchStartedAt: new Date(at),
      active: true,
      orderApplied: false,
    });
    expect(f.client.createPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 63900,
        merchantOrderId: `${f.order.orderNumber}-1`,
        expireAfter: 900,
      }),
    );
    const redirect = new URL(
      f.client.createPayment.mock.calls[0]![0].paymentFlow.merchantUrls
        .redirectUrl,
    );
    expect(redirect.searchParams.get('orderNumber')).toBe(f.order.orderNumber);
    expect(redirect.searchParams.get('source')).toBe('checkout');
    expect(redirect.toString()).not.toContain(f.token);
    expect(f.order.pricing).toEqual({
      currency: 'INR',
      subtotal: 599,
      shippingFee: 40,
      discount: 0,
      grandTotal: 639,
    });
    expect(f.order.timeline).toHaveLength(1);
  });

  it('reuses an unexpired pending checkout without provider request or new reservation', async () => {
    const f = fixture();
    const first = await f.service.initiate(f.order.orderNumber, f.token);
    await expect(
      f.freshService().initiate(f.order.orderNumber, f.token),
    ).resolves.toEqual(first);
    expect(f.client.createPayment).toHaveBeenCalledTimes(1);
    expect(f.client.getOrderStatus).not.toHaveBeenCalled();
    expect(f.paymentRows).toHaveLength(1);
  });

  it('canonically expires the previous attempt before reserving a retry', async () => {
    const f = fixture();
    await f.service.initiate(f.order.orderNumber, f.token);
    f.paymentRows[0]!.expireAt = new Date(at - 1);
    f.client.getOrderStatus.mockResolvedValueOnce({
      ...canonical(f.paymentRows[0]!.merchantOrderId, 'PENDING'),
      expireAt: at - 1,
    });
    const second = await f.service.initiate(f.order.orderNumber, f.token);
    expect(second.attempt).toBe(2);
    expect(f.paymentRows[0]).toMatchObject({
      state: State.EXPIRED,
      active: false,
      orderApplied: true,
    });
    expect(f.paymentRows[0]).not.toHaveProperty('tokenUrl');
    expect(f.order.status).toBe(OrderStatus.PENDING);
    expect(f.order.payment.status).toBe(PaymentStatus.PENDING);
  });

  it('enforces configurable cap without consuming ordinals during contention', async () => {
    const f = fixture(2);
    for (let i = 1; i <= 2; i++) {
      const attempt = await f.service.initiate(f.order.orderNumber, f.token);
      expect(attempt.attempt).toBe(i);
      f.client.getOrderStatus.mockResolvedValueOnce(
        canonical(attempt.merchantOrderId, 'FAILED'),
      );
      await f.service.reconcile(attempt.merchantOrderId);
    }
    await expect(
      f.service.initiate(f.order.orderNumber, f.token),
    ).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_ATTEMPT_LIMIT_REACHED,
    });
    expect(f.paymentRows).toHaveLength(2);
    expect(f.client.createPayment).toHaveBeenCalledTimes(2);
  });

  it.each([PaymentMethod.COD])(
    'rejects unsupported %s without touching provider or reservation',
    async (method) => {
      const f = fixture();
      f.order.payment.method = method;
      await expect(
        f.service.initiate(f.order.orderNumber, f.token),
      ).rejects.toMatchObject({
        errorCode: ERROR_CODES.PAYMENT_METHOD_NOT_SUPPORTED,
      });
      expect(f.client.createPayment).not.toHaveBeenCalled();
      expect(f.paymentRows).toHaveLength(0);
    },
  );

  it('rejects already paid Orders', async () => {
    const f = fixture();
    f.order.payment.status = PaymentStatus.PAID;
    await expect(
      f.service.initiate(f.order.orderNumber, f.token),
    ).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_ALREADY_COMPLETED,
    });
    expect(f.client.createPayment).not.toHaveBeenCalled();
  });

  it.each(
    Object.values(OrderStatus).filter((value) => value !== OrderStatus.PENDING),
  )('rejects nonpayable Order status %s', async (state) => {
    const f = fixture();
    f.order.status = state;
    await expect(
      f.service.initiate(f.order.orderNumber, f.token),
    ).rejects.toMatchObject({ errorCode: ERROR_CODES.ORDER_NOT_PAYABLE });
    expect(f.paymentRows).toHaveLength(0);
  });

  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER, Infinity])(
    'rejects invalid/overflowing saved rupee total %s',
    async (total) => {
      const f = fixture();
      f.order.pricing.grandTotal = total;
      await expect(
        f.service.initiate(f.order.orderNumber, f.token),
      ).rejects.toMatchObject({
        errorCode: ERROR_CODES.INVALID_PAYMENT_AMOUNT,
      });
      expect(f.client.createPayment).not.toHaveBeenCalled();
    },
  );

  it('uses require plus scoped repository authorization for both initiate and status', async () => {
    const f = fixture();
    await expect(f.service.initiate(f.order.orderNumber)).rejects.toMatchObject(
      { status: 401 },
    );
    await expect(
      f.service.status(f.order.orderNumber, f.access.derive('different-owner')),
    ).rejects.toMatchObject({ errorCode: 'ORDER_NOT_FOUND' });
    expect(f.orderModel.findOne).toHaveBeenCalledWith({
      orderNumber: f.order.orderNumber,
      accessTokenHash: f.access.hash(f.access.derive('different-owner')),
    });
    expect(f.client.createPayment).not.toHaveBeenCalled();
  });

  it('coordinates simultaneous initiations across service instances with only one /pay', async () => {
    const f = fixture();
    const results = await Promise.allSettled([
      f.service.initiate(f.order.orderNumber, f.token),
      f.freshService().initiate(f.order.orderNumber, f.token),
    ]);
    expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
    expect(f.client.createPayment).toHaveBeenCalledTimes(1);
    expect(f.paymentRows).toHaveLength(1);
    expect(f.paymentRows[0]?.attempt).toBe(1);
  });

  it('rechecks unique reservation collisions without skipping attempt numbers', async () => {
    const f = fixture();
    f.paymentModel.create.mockRejectedValueOnce(
      Object.assign(new Error('race'), { code: 11000 }),
    );
    await expect(
      f.service.initiate(f.order.orderNumber, f.token),
    ).resolves.toMatchObject({ attempt: 1 });
    expect(f.paymentModel.create).toHaveBeenCalledTimes(2);
    expect(f.client.createPayment).toHaveBeenCalledTimes(1);
  });

  it('never creates another attempt on an unknown /pay outcome', async () => {
    const f = fixture();
    f.client.createPayment.mockRejectedValueOnce(
      new ApplicationException(
        'timeout',
        ERROR_CODES.PAYMENT_PROVIDER_TIMEOUT,
        HttpStatus.GATEWAY_TIMEOUT,
      ),
    );
    await expect(
      f.service.initiate(f.order.orderNumber, f.token),
    ).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_PROVIDER_TIMEOUT,
    });
    f.client.getOrderStatus.mockRejectedValueOnce(
      new ApplicationException(
        'not found',
        ERROR_CODES.PAYMENT_PROVIDER_REQUEST_ERROR,
        HttpStatus.BAD_GATEWAY,
      ),
    );
    await expect(
      f.service.initiate(f.order.orderNumber, f.token),
    ).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_PROVIDER_REQUEST_ERROR,
    });
    expect(f.paymentRows[0]).toMatchObject({
      state: State.CREATED,
      active: true,
      dispatchStartedAt: new Date(at),
    });
    expect(f.client.createPayment).toHaveBeenCalledTimes(1);
    expect(f.paymentRows).toHaveLength(1);
  });

  it('completes pending Payment and persists one paid/timeline/transaction/date Order effect', async () => {
    const f = fixture();
    const result = await f.service.initiate(f.order.orderNumber, f.token);
    await f.service.reconcile(result.merchantOrderId, 'webhook');
    expect(f.paymentRows[0]).toMatchObject({
      state: State.COMPLETED,
      active: false,
      orderApplied: true,
      completedAt: new Date(at),
      transactionId: `tx-${result.merchantOrderId}`,
      utr: 'test-utr',
    });
    expect(f.order.payment).toMatchObject({
      status: PaymentStatus.PAID,
      paidAt: new Date(at),
      transactionId: `tx-${result.merchantOrderId}`,
    });
    expect(f.order.status).toBe(OrderStatus.CONFIRMED);
    expect(f.order.timeline).toHaveLength(2);
    expect(f.paymentRows[0]).not.toHaveProperty('tokenUrl');
    expect(f.client.getOrderStatus).toHaveBeenCalledWith(
      result.merchantOrderId,
      true,
    );
    const response = OrderMapper.toResponse(f.order);
    expect(response.payment).toEqual({
      method: PaymentMethod.UPI,
      status: PaymentStatus.PAID,
      onlineAmount: 639,
      codAmount: 0,
    });
    expect(response.payment).not.toHaveProperty('merchantOrderId');
    expect(response.payment).not.toHaveProperty('paidAt');
  });

  it('charges exactly 30% for partial COD and preserves the 70% delivery balance', async () => {
    const f = fixture();
    f.order.payment = {
      method: PaymentMethod.PARTIAL_COD,
      status: PaymentStatus.PENDING,
      onlineAmount: 191.7,
      codAmount: 447.3,
    };
    const initiated = await f.service.initiate(f.order.orderNumber, f.token);
    expect(initiated).toMatchObject({
      amount: 19170,
      paymentStatus: PaymentStatus.PENDING,
    });
    expect(f.client.createPayment).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 19170 }),
    );
    f.client.getOrderStatus.mockResolvedValueOnce(
      canonical(initiated.merchantOrderId, 'COMPLETED', 19170),
    );
    await f.service.reconcile(initiated.merchantOrderId, 'webhook');
    expect(f.order.payment).toMatchObject({
      method: PaymentMethod.PARTIAL_COD,
      status: PaymentStatus.PARTIALLY_PAID,
      onlineAmount: 191.7,
      codAmount: 447.3,
      transactionId: `tx-${initiated.merchantOrderId}`,
      paidAt: new Date(at),
    });
    expect(f.order.pricing.grandTotal).toBe(639);
    expect(f.order.timeline).toHaveLength(2);

    const polled = await f.service.status(f.order.orderNumber, f.token);
    expect(polled.paymentStatus).toBe(PaymentStatus.PARTIALLY_PAID);
    expect(f.order.timeline).toHaveLength(2);
  });

  it('recovers historical phonepe orders as full UPI payments without exposing the retired method', async () => {
    const f = fixture();
    f.order.payment = {
      method: LEGACY_PHONEPE_PAYMENT_METHOD,
      status: PaymentStatus.PENDING,
    };
    const initiated = await f.service.initiate(f.order.orderNumber, f.token);
    expect(initiated.amount).toBe(63900);
    await f.service.reconcile(initiated.merchantOrderId, 'webhook');
    expect(f.order.payment.status).toBe(PaymentStatus.PAID);
    expect(OrderMapper.toResponse(f.order).payment).toMatchObject({
      method: PaymentMethod.UPI,
      status: PaymentStatus.PAID,
    });
  });

  it('fails pending Payment but leaves the Order retryable', async () => {
    const f = fixture();
    const result = await f.service.initiate(f.order.orderNumber, f.token);
    f.client.getOrderStatus.mockResolvedValueOnce(
      canonical(result.merchantOrderId, 'FAILED'),
    );
    await f.service.reconcile(result.merchantOrderId);
    expect(f.order.status).toBe(OrderStatus.PENDING);
    expect(f.order.payment.status).toBe(PaymentStatus.FAILED);
    expect(f.order.timeline).toHaveLength(1);
    expect(f.paymentRows[0]?.active).toBe(false);
    await expect(
      f.service.initiate(f.order.orderNumber, f.token),
    ).resolves.toMatchObject({ attempt: 2 });
  });

  it.each(['duplicate completion', 'failed after completion'])(
    'treats %s as a terminal no-op',
    async () => {
      const f = fixture();
      const result = await f.service.initiate(f.order.orderNumber, f.token);
      await f.service.reconcile(result.merchantOrderId);
      f.client.getOrderStatus.mockResolvedValueOnce(
        canonical(result.merchantOrderId, 'FAILED'),
      );
      jest.setSystemTime(at + 10000);
      await f.service.reconcile(result.merchantOrderId, 'webhook');
      expect(f.paymentRows[0]?.state).toBe(State.COMPLETED);
      expect(f.order.timeline).toHaveLength(2);
      expect(f.order.payment.paidAt).toEqual(new Date(at));
      expect(f.client.getOrderStatus).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['top-level', 'successful detail'])(
    'fails %s amount mismatch without ever paying Order',
    async (location) => {
      const f = fixture();
      const result = await f.service.initiate(f.order.orderNumber, f.token);
      const provider = canonical(result.merchantOrderId);
      if (location === 'top-level') provider.amount++;
      else provider.paymentDetails![0]!.amount = 63800;
      f.client.getOrderStatus.mockResolvedValueOnce(provider);
      await f.service.reconcile(result.merchantOrderId);
      expect(f.paymentRows[0]).toMatchObject({
        state: State.FAILED,
        errorCode: ERROR_CODES.PAYMENT_AMOUNT_MISMATCH,
        active: false,
      });
      expect(f.order.payment.status).toBe(PaymentStatus.FAILED);
      expect(f.order.status).toBe(OrderStatus.PENDING);
      expect(f.order.timeline).toHaveLength(1);
      expect(f.order.payment.paidAt).toBeUndefined();
    },
  );

  it('refuses completion without a genuine successful transaction ID', async () => {
    const f = fixture();
    const row = f.seed();
    f.client.getOrderStatus.mockResolvedValueOnce({
      ...canonical(row.merchantOrderId),
      paymentDetails: [],
    });
    await expect(
      f.service.reconcile(row.merchantOrderId),
    ).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_PROVIDER_RESPONSE_INVALID,
    });
    expect(row.state).toBe(State.PENDING);
    expect(row.active).toBe(true);
    expect(f.order.payment.status).toBe(PaymentStatus.PENDING);
  });

  it('refuses a canonical response with a different known provider identity', async () => {
    const f = fixture();
    const row = f.seed();
    f.client.getOrderStatus.mockResolvedValueOnce({
      ...canonical(row.merchantOrderId),
      orderId: 'different-order',
    });
    await expect(
      f.service.reconcile(row.merchantOrderId),
    ).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_PROVIDER_RESPONSE_INVALID,
    });
    expect(row.state).toBe(State.PENDING);
    expect(f.order.timeline).toHaveLength(1);
  });

  it('applies concurrent webhook and poll completion only once', async () => {
    const f = fixture();
    const row = f.seed();
    await Promise.all([
      f.service.reconcile(row.merchantOrderId, 'webhook'),
      f.freshService().reconcile(row.merchantOrderId, 'poll'),
    ]);
    expect(f.order.timeline).toHaveLength(2);
    expect(f.order.payment.status).toBe(PaymentStatus.PAID);
    expect(row).toMatchObject({
      state: State.COMPLETED,
      orderApplied: true,
      active: false,
    });
  });

  it('a losing Payment CAS cannot apply its stale completion', async () => {
    const f = fixture();
    const row = f.seed();
    jest.spyOn(f.payments, 'updateIfState').mockResolvedValueOnce({
      acknowledged: true,
      matchedCount: 0,
      modifiedCount: 0,
      upsertedCount: 0,
      upsertedId: null,
    });
    await f.service.reconcile(row.merchantOrderId);
    expect(row.state).toBe(State.PENDING);
    expect(f.order.timeline).toHaveLength(1);
  });

  it('repairs completed Payment after a losing/conflicting Order update', async () => {
    const f = fixture();
    const row = f.seed();
    jest
      .spyOn(f.orderRepository, 'confirmPhonePePayment')
      .mockResolvedValueOnce({
        acknowledged: true,
        matchedCount: 0,
        modifiedCount: 0,
        upsertedCount: 0,
        upsertedId: null,
      });
    await expect(
      f.service.reconcile(row.merchantOrderId),
    ).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_PERSISTENCE_CONFLICT,
    });
    expect(row).toMatchObject({
      state: State.COMPLETED,
      active: true,
      orderApplied: false,
    });
    expect(f.order.timeline).toHaveLength(1);
    await expect(f.freshService().reconcilePendingAttempts()).resolves.toEqual({
      examined: 1,
      succeeded: 1,
      failed: 0,
    });
    expect(f.order.timeline).toHaveLength(2);
    expect(row.active).toBe(false);
    expect(f.client.getOrderStatus).toHaveBeenCalledTimes(1);
  });

  it('duplicate webhook repairs crash after Order write before Payment acknowledgement', async () => {
    const f = fixture();
    const row = f.seed();
    jest
      .spyOn(f.payments, 'markOrderApplied')
      .mockRejectedValueOnce(new Error('synthetic database interruption'));
    await expect(f.service.reconcile(row.merchantOrderId)).rejects.toThrow(
      'synthetic database interruption',
    );
    expect(f.order.timeline).toHaveLength(2);
    expect(row.active).toBe(true);
    expect(row.orderApplied).toBe(false);
    jest.setSystemTime(at + 60000);
    await f.freshService().reconcile(row.merchantOrderId, 'webhook');
    expect(f.order.timeline).toHaveLength(2);
    expect(f.order.payment.paidAt).toEqual(new Date(at));
    expect(row.orderApplied).toBe(true);
    expect(row.active).toBe(false);
  });

  it('a delayed /pay response cannot resurrect a terminal payment or checkout URL', async () => {
    const f = fixture();
    let complete!: (value: PhonePeCreatePaymentResponse) => void;
    let dispatched!: () => void;
    const dispatchSeen = new Promise<void>((resolve) => {
      dispatched = resolve;
    });
    f.client.createPayment.mockImplementationOnce(() => {
      dispatched();
      return new Promise((resolve) => {
        complete = resolve;
      });
    });
    const initiation = f.service.initiate(f.order.orderNumber, f.token);
    const rejected = expect(initiation).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_ALREADY_COMPLETED,
    });
    await dispatchSeen;
    const row = f.paymentRows[0]!;
    await f.freshService().reconcile(row.merchantOrderId, 'webhook');
    complete({
      orderId: `provider-${row.merchantOrderId}`,
      state: 'PENDING',
      expireAt: at + 900000,
      redirectUrl: 'https://checkout.example.test/late-secret',
    });
    await rejected;
    expect(row.state).toBe(State.COMPLETED);
    expect(row).not.toHaveProperty('tokenUrl');
    expect(f.order.timeline).toHaveLength(2);
  });

  it('recovers /pay success after its immediate persistence write failed', async () => {
    const f = fixture();
    jest
      .spyOn(f.payments, 'recordCheckout')
      .mockRejectedValueOnce(new Error('interrupted save'));
    await expect(
      f.service.initiate(f.order.orderNumber, f.token),
    ).rejects.toThrow('interrupted save');
    const row = f.paymentRows[0]!;
    expect(row.state).toBe(State.CREATED);
    row.createdAt = new Date(at - 600000);
    await f.freshService().reconcilePendingAttempts();
    expect(row).toMatchObject({
      state: State.COMPLETED,
      orderApplied: true,
      active: false,
    });
    expect(f.order.payment.status).toBe(PaymentStatus.PAID);
    expect(f.client.createPayment).toHaveBeenCalledTimes(1);
  });

  it('sweep dispatches stale CREATED that was reserved but never sent', async () => {
    const f = fixture();
    const row = f.seed(f.order, State.CREATED);
    await expect(f.service.reconcilePendingAttempts()).resolves.toEqual({
      examined: 1,
      succeeded: 1,
      failed: 0,
    });
    expect(row.state).toBe(State.PENDING);
    expect(row.dispatchStartedAt).toEqual(new Date(at));
    expect(f.client.createPayment).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'initiate',
        path: 'sweep',
        providerState: 'PENDING',
        merchantOrderId: row.merchantOrderId,
      }),
    );
  });

  it('sweep recovers stale dispatched CREATED by status without a second /pay', async () => {
    const f = fixture();
    const row = f.seed(f.order, State.CREATED);
    row.dispatchStartedAt = new Date(at - 600000);
    await f.service.reconcilePendingAttempts();
    expect(row.state).toBe(State.COMPLETED);
    expect(f.client.createPayment).not.toHaveBeenCalled();
    expect(f.order.timeline).toHaveLength(2);
  });

  it('keeps recovered pending CREATED reserved when checkout URL was lost', async () => {
    const f = fixture();
    const row = f.seed(f.order, State.CREATED);
    row.dispatchStartedAt = new Date(at - 600000);
    f.client.getOrderStatus.mockImplementation((id) =>
      Promise.resolve(canonical(id, 'PENDING')),
    );
    await f.service.reconcilePendingAttempts();
    await expect(
      f.service.initiate(f.order.orderNumber, f.token),
    ).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_INITIATION_IN_PROGRESS,
    });
    expect(row.state).toBe(State.PENDING);
    expect(row.active).toBe(true);
    expect(f.paymentRows).toHaveLength(1);
    expect(f.client.createPayment).not.toHaveBeenCalled();
  });

  it('sweep handles stale pending oldest first, continues after timeout and partial batch failure', async () => {
    const f = fixture();
    const later = f.seed(f.order, State.PENDING, 600000);
    const olderOrder = f.addOrder();
    const older = f.seed(olderOrder, State.PENDING, 900000);
    f.client.getOrderStatus.mockRejectedValueOnce(
      new ApplicationException(
        'timeout',
        ERROR_CODES.PAYMENT_PROVIDER_TIMEOUT,
        HttpStatus.GATEWAY_TIMEOUT,
      ),
    );
    await expect(f.service.reconcilePendingAttempts()).resolves.toEqual({
      examined: 2,
      succeeded: 1,
      failed: 1,
    });
    expect(f.client.getOrderStatus.mock.calls.map(([id]) => id)).toEqual([
      older.merchantOrderId,
      later.merchantOrderId,
    ]);
    expect(older.state).toBe(State.PENDING);
    expect(older.active).toBe(true);
    expect(later.state).toBe(State.COMPLETED);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        path: 'sweep',
        merchantOrderId: older.merchantOrderId,
        errorCode: ERROR_CODES.PAYMENT_PROVIDER_TIMEOUT,
      }),
    );
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        path: 'sweep',
        merchantOrderId: later.merchantOrderId,
        providerState: 'COMPLETED',
      }),
    );
  });

  it('bounds sweep batch and skips fresh pending/already acknowledged terminal rows', async () => {
    const f = fixture();
    const fresh = f.seed(f.order, State.PENDING, 1);
    const old1 = f.seed(f.addOrder());
    const old2 = f.seed(f.addOrder());
    await expect(
      f.service.reconcilePendingAttempts(300000, 1),
    ).resolves.toEqual({ examined: 1, succeeded: 1, failed: 0 });
    expect(fresh.state).toBe(State.PENDING);
    expect(old1.orderApplied).toBe(true);
    expect(old2.orderApplied).toBe(false);
    await f.service.reconcilePendingAttempts();
    expect(f.client.getOrderStatus).toHaveBeenCalledTimes(2);
  });

  it.each([
    [-1, 50],
    [1.5, 50],
    [300000, 0],
    [300000, 1001],
  ])('rejects invalid sweep parameters %s/%s', async (age, limit) => {
    const f = fixture();
    await expect(
      f.service.reconcilePendingAttempts(age, limit),
    ).rejects.toMatchObject({ errorCode: 'INVALID_RECONCILIATION_BATCH' });
    expect(f.client.getOrderStatus).not.toHaveBeenCalled();
  });

  it('status returns only allowlisted data and excludes internal checkout/transaction/support fields', async () => {
    const f = fixture();
    const row = f.seed();
    const result = await f.service.status(f.order.orderNumber, f.token);
    expect(result.state).toBe(State.COMPLETED);
    for (const key of [
      'tokenUrl',
      'transactionId',
      'utr',
      'lastProviderSnapshot',
      'phonepeOrderId',
      'orderId',
      'active',
    ])
      expect(result).not.toHaveProperty(key);
    expect(f.paymentRows[0]?.merchantOrderId).toBe(row.merchantOrderId);
  });

  it('rejects missing payments and stale saved totals', async () => {
    const f = fixture();
    await expect(
      f.service.status(f.order.orderNumber, f.token),
    ).rejects.toMatchObject({ errorCode: ERROR_CODES.PAYMENT_NOT_FOUND });
    const row = f.seed();
    f.order.pricing.grandTotal = 640;
    await expect(
      f.service.initiate(f.order.orderNumber, f.token),
    ).rejects.toMatchObject({ errorCode: ERROR_CODES.INVALID_PAYMENT_AMOUNT });
    expect(row.state).toBe(State.PENDING);
  });

  it('uses safe structured logs without guest tokens, checkout links or raw failure messages', async () => {
    const f = fixture();
    const first = await f.service.initiate(f.order.orderNumber, f.token);
    f.client.getOrderStatus.mockRejectedValueOnce(
      new Error(`synthetic-secret ${f.token}`),
    );
    await expect(f.service.reconcile(first.merchantOrderId)).rejects.toThrow(
      'synthetic-secret',
    );
    const logged = JSON.stringify([...log.mock.calls, ...warn.mock.calls]);
    expect(logged).toContain(f.order.orderNumber);
    expect(logged).toContain('durationMs');
    for (const secret of [
      f.token,
      'synthetic-secret',
      'https://checkout',
      'synthetic-order-secret',
    ])
      expect(logged).not.toContain(secret);
  });
});

describe('PhonePe payment confirmation emails and race safety', () => {
  let log: jest.SpiedFunction<Logger['log']>;
  let warn: jest.SpiedFunction<Logger['warn']>;

  beforeEach(() => {
    jest.useFakeTimers({ now: at });
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  function emailIntegratedFixture(
    method: PaymentMethod.UPI | PaymentMethod.PARTIAL_COD = PaymentMethod.UPI,
  ) {
    const mailConfig = {
      smtp: {
        host: 'smtp.example.test',
        port: 465,
        secure: true,
        user: 'orders@example.test',
        pass: 'test-smtp-pass',
      },
      fromName: 'Harsh Hasthkala',
      fromAddress: 'orders@example.test',
      adminAccount: 'admin@example.test',
      siteUrl: 'https://harshhasthkala.com',
      maxAttempts: 5,
      leaseMs: 120_000,
    };
    const config = new ConfigService({
      orderAccessSecret: 'synthetic-order-secret-not-for-production',
      phonepe: {
        maxAttempts: 5,
        redirectUrlBase: 'https://shop.example.test/status',
        paymentExpirySeconds: 900,
      },
      mail: mailConfig,
    });
    const access = new OrderAccessService(config);
    const token = access.derive('email-fixture');
    const { onlineAmount, codAmount, onlineAmountPaise } =
      calculateOrderPaymentAmounts(639, method);

    const order = {
      _id: new Types.ObjectId(),
      orderNumber: 'ORD-20260918-EMAIL0000001',
      accessTokenHash: access.hash(token),
      status: OrderStatus.PENDING,
      customer: {
        customerName: 'Meera Nair',
        guestEmail: 'meera@example.com',
        guestPhone: '+919876543210',
      },
      shipping: {
        fullName: 'Meera Nair',
        phone: '+919876543210',
        email: 'meera@example.com',
        addressLine1: '22 Artisan Lane',
        city: 'Kochi',
        state: 'KL',
        postalCode: '682001',
        country: 'IN',
      },
      billing: {
        fullName: 'Meera Nair',
        phone: '+919876543210',
        email: 'meera@example.com',
        addressLine1: '22 Artisan Lane',
        city: 'Kochi',
        state: 'KL',
        postalCode: '682001',
        country: 'IN',
      },
      payment: {
        method,
        status: PaymentStatus.PENDING,
        onlineAmount,
        codAmount,
        merchantOrderId: 'ORD-20260918-EMAIL0000001-1',
      },
      pricing: {
        currency: 'INR',
        subtotal: 599,
        shippingFee: 40,
        discount: 0,
        grandTotal: 639,
      },
      timeline: [{ status: OrderStatus.PENDING, timestamp: new Date(at) }],
      items: [
        {
          variantSnapshot: {
            sku: 'HHK-LAMP-01',
            name: 'Brass Diya',
            price: 599,
            attributes: {},
          },
          quantity: 1,
          subtotal: 599,
        },
      ],
    } as unknown as Order;

    const orderRows: Order[] = [order];
    const paymentRows: Payment[] = [
      Object.assign(
        new PaymentModel({
          orderId: order._id,
          orderNumber: order.orderNumber,
          merchantOrderId: `${order.orderNumber}-1`,
          attempt: 1,
          amount: onlineAmountPaise,
        }).toObject<Payment>(),
        {
          state: State.PENDING,
          phonepeOrderId: `provider-${order.orderNumber}-1`,
          expireAt: new Date(at + 900_000),
          createdAt: new Date(at),
          updatedAt: new Date(at),
        },
      ),
    ];

    const outboxRows: EmailOutbox[] = [];
    const sentMessages: SendMailOptions[] = [];

    const mailer = {
      sendMail: jest.fn((options: SendMailOptions) => {
        sentMessages.push(options);
        return Promise.resolve();
      }),
    };

    const outboxRepo = {
      ensureOrderConfirmation: jest.fn<
        Promise<EmailOutbox>,
        [Types.ObjectId, string, string, number, Date?]
      >(
        (
          orderId,
          orderNumber,
          paymentMethod,
          maxAttempts,
          now = new Date(),
        ) => {
          const existing = outboxRows.find(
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
          outboxRows.push(created);
          return Promise.resolve({ ...created });
        },
      ),
      findByOrderIdAndType: jest.fn(
        (orderId: Types.ObjectId, type: EmailOutboxType) =>
          Promise.resolve(
            outboxRows.find(
              (row) => row.orderId.equals(orderId) && row.type === type,
            ) ?? null,
          ),
      ),
      claimProcessing: jest.fn(
        (id: Types.ObjectId, owner: string, now: Date, leaseUntil: Date) => {
          const row = outboxRows.find((item) => item._id.equals(id));
          if (
            !row ||
            (row.status !== EmailOutboxStatus.PENDING &&
              row.status !== EmailOutboxStatus.RETRY) ||
            row.nextAttemptAt > now ||
            (row.leaseUntil && row.leaseUntil > now)
          ) {
            return Promise.resolve(null);
          }
          row.status = EmailOutboxStatus.PROCESSING;
          row.leaseOwner = owner;
          row.leaseUntil = leaseUntil;
          return Promise.resolve({ ...row });
        },
      ),
      markCustomerSent: jest.fn(
        (id: Types.ObjectId, owner: string, sentAt: Date) => {
          const row = outboxRows.find(
            (item) => item._id.equals(id) && item.leaseOwner === owner,
          );
          if (!row) return Promise.resolve({ modifiedCount: 0 });
          row.customerSentAt = sentAt;
          return Promise.resolve({ modifiedCount: 1 });
        },
      ),
      markAdminSent: jest.fn(
        (id: Types.ObjectId, owner: string, sentAt: Date) => {
          const row = outboxRows.find(
            (item) => item._id.equals(id) && item.leaseOwner === owner,
          );
          if (!row) return Promise.resolve({ modifiedCount: 0 });
          row.adminSentAt = sentAt;
          return Promise.resolve({ modifiedCount: 1 });
        },
      ),
      markSent: jest.fn((id: Types.ObjectId, owner: string, sentAt: Date) => {
        const row = outboxRows.find(
          (item) => item._id.equals(id) && item.leaseOwner === owner,
        );
        if (!row) return Promise.resolve({ modifiedCount: 0 });
        row.status = EmailOutboxStatus.SENT;
        row.sentAt = sentAt;
        delete row.leaseOwner;
        delete row.leaseUntil;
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
          const row = outboxRows.find(
            (item) => item._id.equals(id) && item.leaseOwner === owner,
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

    const orderModel = {
      findOne: jest.fn((filter: Fields) => query(orderRows, filter)),
      updateOne: jest.fn((filter: Fields, mutation: Fields) => ({
        exec: () => Promise.resolve(update(orderRows, filter, mutation)),
      })),
    };
    const paymentModel = {
      findOne: jest.fn((filter: Fields) => query(paymentRows, filter)),
      find: jest.fn((filter: Fields) => query(paymentRows, filter, false)),
      updateOne: jest.fn((filter: Fields, mutation: Fields) => ({
        exec: () => Promise.resolve(update(paymentRows, filter, mutation)),
      })),
    };

    const orderEmailService = new OrderEmailService(
      outboxRepo as unknown as EmailOutboxRepository,
      mailer as unknown as SmtpMailerService,
      config,
      orderModel as never,
    );
    const orderRepository = new OrderRepository(orderModel as never);
    const orders = new OrderService(
      orderRepository,
      access,
      {} as never,
      {} as never,
      {} as never,
      orderEmailService,
    );
    const payments = new PaymentRepository(paymentModel as never);
    const client = {
      createPayment: jest.fn(),
      getOrderStatus: jest
        .fn<Promise<PhonePeOrderStatusResponse>, [string, boolean?]>()
        .mockImplementation((id) =>
          Promise.resolve(canonical(id, 'COMPLETED', onlineAmountPaise)),
        ),
    };
    const paymentService = new PaymentService(
      config,
      orders,
      payments,
      client as never,
    );

    return {
      order,
      paymentRows,
      outboxRows,
      sentMessages,
      mailer,
      client,
      token,
      orders,
      paymentService,
      onlineAmountPaise,
    };
  }

  it.each([PaymentMethod.UPI, PaymentMethod.PARTIAL_COD] as const)(
    'sends confirmation emails exactly once for %s when PhonePe completes, even under duplicate webhook and poll races',
    async (method) => {
      const f = emailIntegratedFixture(method);
      const merchantOrderId = f.paymentRows[0]!.merchantOrderId;

      await Promise.all([
        f.paymentService.reconcile(merchantOrderId, 'webhook'),
        f.paymentService.reconcile(merchantOrderId, 'webhook'),
        f.paymentService.status(f.order.orderNumber, f.token),
      ]);

      expect(f.order.status).toBe(OrderStatus.CONFIRMED);
      expect(f.order.payment.status).toBe(
        method === PaymentMethod.PARTIAL_COD
          ? PaymentStatus.PARTIALLY_PAID
          : PaymentStatus.PAID,
      );
      expect(f.outboxRows).toHaveLength(1);
      expect(f.outboxRows[0]?.status).toBe(EmailOutboxStatus.SENT);
      expect(f.sentMessages).toHaveLength(2);
      expect(f.sentMessages.map((msg) => msg.to)).toEqual([
        'meera@example.com',
        'admin@example.test',
      ]);
      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'email.outbox.sent',
          orderNumber: f.order.orderNumber,
        }),
      );
    },
  );

  it.each(['PENDING', 'FAILED'] as const)(
    'never enqueues or sends confirmation emails when PhonePe returns %s',
    async (providerState) => {
      const f = emailIntegratedFixture(PaymentMethod.UPI);
      const merchantOrderId = f.paymentRows[0]!.merchantOrderId;
      f.client.getOrderStatus.mockResolvedValue(
        canonical(merchantOrderId, providerState, f.onlineAmountPaise),
      );

      await f.paymentService.reconcile(merchantOrderId, 'webhook');
      await f.paymentService.status(f.order.orderNumber, f.token);

      expect(f.outboxRows).toHaveLength(0);
      expect(f.sentMessages).toHaveLength(0);
      expect(warn).toHaveBeenCalledTimes(0);
    },
  );

  it('never sends confirmation emails when PhonePe payment attempt expires', async () => {
    const f = emailIntegratedFixture(PaymentMethod.PARTIAL_COD);
    const payment = f.paymentRows[0]!;
    payment.expireAt = new Date(at - 1_000);
    f.client.getOrderStatus.mockResolvedValue({
      ...canonical(payment.merchantOrderId, 'PENDING', f.onlineAmountPaise),
      expireAt: at - 1_000,
    });

    await f.paymentService.reconcile(payment.merchantOrderId, 'sweep');

    expect(payment.state).toBe(State.EXPIRED);
    expect(f.order.status).toBe(OrderStatus.PENDING);
    expect(f.order.payment.status).toBe(PaymentStatus.FAILED);
    expect(f.outboxRows).toHaveLength(0);
    expect(f.sentMessages).toHaveLength(0);
  });

  it('recovers missing confirmation outbox during payment recovery if Order confirmed before process crashed', async () => {
    const f = emailIntegratedFixture(PaymentMethod.UPI);
    const payment = f.paymentRows[0]!;
    // Simulate state left by a crash immediately after Order update and before outbox creation
    payment.state = State.COMPLETED;
    payment.orderApplied = false;
    payment.transactionId = `tx-${payment.merchantOrderId}`;
    payment.completedAt = new Date(at);
    f.order.status = OrderStatus.CONFIRMED;
    f.order.payment.status = PaymentStatus.PAID;
    f.order.payment.transactionId = payment.transactionId;
    f.order.payment.paidAt = payment.completedAt;

    await f.paymentService.status(f.order.orderNumber, f.token);

    expect(payment.orderApplied).toBe(true);
    expect(f.outboxRows).toHaveLength(1);
    expect(f.outboxRows[0]?.status).toBe(EmailOutboxStatus.SENT);
    expect(f.sentMessages).toHaveLength(2);
  });
});
