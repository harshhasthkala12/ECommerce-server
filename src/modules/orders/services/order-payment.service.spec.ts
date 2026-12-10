import { ConfigService } from '@nestjs/config';
import { Types } from 'mongoose';
import { OrderService } from './order.service';
import { OrderAccessService } from './order-access.service';
import {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from '../enums/order-status.enum';
import type { Order } from '../schemas/order.schema';
import type { OrderPaymentEffect } from '../interfaces/order-payment-effect.interface';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';

const result = (modifiedCount: number) => ({
  acknowledged: true,
  matchedCount: modifiedCount,
  modifiedCount,
  upsertedCount: 0,
  upsertedId: null,
});
function setup() {
  const effect: OrderPaymentEffect = {
    orderId: new Types.ObjectId(),
    orderNumber: 'ORD-20260918-000000000001',
    merchantOrderId: 'ORD-20260918-000000000001-1',
    amountPaise: 63900,
    transactionId: 'real-transaction-id',
    paidAt: new Date('2026-09-18T15:00:00Z'),
  };
  const now = new Date('2026-09-18T14:00:00Z');
  const order: Order = {
    _id: effect.orderId,
    orderNumber: effect.orderNumber,
    accessTokenHash: 'test-access-hash',
    idempotencyKeyHash: 'test-idempotency-hash',
    requestFingerprint: 'test-fingerprint',
    customer: { customerName: 'Test Customer', guestPhone: '+919876543210' },
    shipping: {
      fullName: 'Test Customer',
      phone: '+919876543210',
      addressLine1: '1 Street',
      city: 'Delhi',
      state: 'DL',
      postalCode: '110001',
      country: 'IN',
    },
    billing: {
      fullName: 'Test Customer',
      phone: '+919876543210',
      addressLine1: '1 Street',
      city: 'Delhi',
      state: 'DL',
      postalCode: '110001',
      country: 'IN',
    },
    status: OrderStatus.PENDING,
    payment: {
      method: PaymentMethod.UPI,
      status: PaymentStatus.PENDING,
      onlineAmount: 639,
      codAmount: 0,
      merchantOrderId: effect.merchantOrderId,
    },
    pricing: {
      currency: 'INR',
      subtotal: 599,
      discount: 0,
      shippingFee: 40,
      grandTotal: 639,
    },
    timeline: [{ status: OrderStatus.PENDING, timestamp: now }],
    metadata: {},
    items: [],
    createdAt: now,
    updatedAt: now,
  };
  const repository = {
    findForPayment: jest
      .fn<Promise<Order | null>, [Types.ObjectId]>()
      .mockResolvedValue(order),
    findAuthorized: jest
      .fn<Promise<Order | null>, [string, string]>()
      .mockResolvedValue(order),
    linkPhonePeAttempt: jest.fn().mockResolvedValue(result(1)),
    confirmPhonePePayment: jest.fn().mockResolvedValue(result(1)),
    failPhonePePayment: jest.fn().mockResolvedValue(result(1)),
  };
  const access = new OrderAccessService(
    new ConfigService({
      orderAccessSecret: 'synthetic-secret-not-for-production',
    }),
  );
  const service = new OrderService(
    repository as never,
    access,
    {} as never,
    {} as never,
    {} as never,
  );
  const paid = (): Order => ({
    ...order,
    status: OrderStatus.CONFIRMED,
    payment: {
      ...order.payment,
      status: PaymentStatus.PAID,
      transactionId: effect.transactionId,
      paidAt: effect.paidAt,
    },
  });
  return { service, repository, access, order, effect, paid };
}
describe('OrderService minimal payment boundary', () => {
  it('uses existing token validation and exact database scope for internal snapshots', async () => {
    const f = setup();
    const token = f.access.derive('fixture');
    await expect(
      f.service.getAuthorizedForPayment(f.order.orderNumber, token),
    ).resolves.toBe(f.order);
    expect(f.repository.findAuthorized).toHaveBeenCalledWith(
      f.order.orderNumber,
      f.access.hash(token),
    );
  });
  it('rejects missing/malformed guest tokens before any Order query', async () => {
    const f = setup();
    await expect(
      f.service.getAuthorizedForPayment(f.order.orderNumber, 'bad'),
    ).rejects.toMatchObject({ status: 401 });
    expect(f.repository.findAuthorized).not.toHaveBeenCalled();
  });
  it('returns scoped not-found without falling back to unscoped authorization', async () => {
    const f = setup();
    f.repository.findAuthorized.mockResolvedValueOnce(null);
    await expect(
      f.service.getAuthorizedForPayment(
        f.order.orderNumber,
        f.access.derive('fixture'),
      ),
    ).rejects.toMatchObject({ errorCode: 'ORDER_NOT_FOUND' });
    expect(f.repository.findForPayment).not.toHaveBeenCalled();
  });
  it('applies the permitted pending-to-confirmed transition and returns true only for a modified write', async () => {
    const f = setup();
    await expect(f.service.confirmPhonePePayment(f.effect)).resolves.toBe(true);
    expect(f.repository.confirmPhonePePayment).toHaveBeenCalledWith(
      f.effect,
      OrderStatus.PENDING,
      PaymentMethod.UPI,
      PaymentStatus.PAID,
    );
  });
  it.each(
    Object.values(OrderStatus).filter((state) => state !== OrderStatus.PENDING),
  )(
    'refuses invalid transition from %s before issuing payment write',
    async (status) => {
      const f = setup();
      f.order.status = status;
      await expect(
        f.service.confirmPhonePePayment(f.effect),
      ).rejects.toMatchObject({
        errorCode: ERROR_CODES.INVALID_ORDER_STATUS_TRANSITION,
      });
      expect(f.repository.confirmPhonePePayment).not.toHaveBeenCalled();
    },
  );
  it('zero modifiedCount is accepted only after proving an identical paid replay', async () => {
    const f = setup();
    f.repository.confirmPhonePePayment.mockResolvedValueOnce(result(0));
    f.repository.findForPayment
      .mockResolvedValueOnce(f.order)
      .mockResolvedValueOnce(f.paid());
    await expect(f.service.confirmPhonePePayment(f.effect)).resolves.toBe(
      false,
    );
    expect(f.repository.findForPayment).toHaveBeenCalledTimes(2);
  });
  it('zero modifiedCount without paid replay proof leaves recovery blocked', async () => {
    const f = setup();
    f.repository.confirmPhonePePayment.mockResolvedValueOnce(result(0));
    await expect(
      f.service.confirmPhonePePayment(f.effect),
    ).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_PERSISTENCE_CONFLICT,
    });
  });
  it('does not issue another update for already-applied identical payment', async () => {
    const f = setup();
    f.repository.findForPayment.mockResolvedValueOnce(f.paid());
    await expect(f.service.confirmPhonePePayment(f.effect)).resolves.toBe(
      false,
    );
    expect(f.repository.confirmPhonePePayment).not.toHaveBeenCalled();
  });
  it('a different transaction/date is not accepted as an identical replay', async () => {
    const f = setup();
    f.repository.confirmPhonePePayment.mockResolvedValueOnce(result(0));
    f.repository.findForPayment
      .mockResolvedValueOnce(f.order)
      .mockResolvedValueOnce({
        ...f.paid(),
        payment: { ...f.paid().payment, transactionId: 'other-payment' },
      });
    await expect(
      f.service.confirmPhonePePayment(f.effect),
    ).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_PERSISTENCE_CONFLICT,
    });
  });
  it.each(['amount', 'method', 'transaction', 'date'])(
    'rejects invalid payment %s before Order write',
    async (invalid) => {
      const f = setup();
      if (invalid === 'amount') f.effect.amountPaise++;
      else if (invalid === 'method') f.order.payment.method = PaymentMethod.COD;
      else if (invalid === 'transaction') f.effect.transactionId = undefined;
      else f.effect.paidAt = undefined;
      await expect(
        f.service.confirmPhonePePayment(f.effect),
      ).rejects.toMatchObject({
        errorCode: ERROR_CODES.PAYMENT_AMOUNT_MISMATCH,
      });
      expect(f.repository.confirmPhonePePayment).not.toHaveBeenCalled();
    },
  );
  it('linking accepts an unchanged write only for the same payable linked snapshot', async () => {
    const f = setup();
    f.repository.linkPhonePeAttempt.mockResolvedValueOnce(result(0));
    await expect(
      f.service.linkPhonePeAttempt(f.effect),
    ).resolves.toBeUndefined();
    f.order.payment.status = PaymentStatus.PAID;
    f.repository.linkPhonePeAttempt.mockResolvedValueOnce(result(0));
    await expect(f.service.linkPhonePeAttempt(f.effect)).rejects.toMatchObject({
      errorCode: ERROR_CODES.ORDER_NOT_PAYABLE,
    });
  });
  it('failed replay can never downgrade an already paid Order', async () => {
    const f = setup();
    f.repository.failPhonePePayment.mockResolvedValueOnce(result(0));
    f.repository.findForPayment
      .mockResolvedValueOnce(f.order)
      .mockResolvedValueOnce(f.paid());
    await expect(
      f.service.failPhonePePayment(f.effect),
    ).resolves.toBeUndefined();
  });

  it('marks a completed partial-COD charge partially paid and keeps its split', async () => {
    const f = setup();
    f.order.payment = {
      ...f.order.payment,
      method: PaymentMethod.PARTIAL_COD,
      onlineAmount: 191.7,
      codAmount: 447.3,
    };
    f.effect.amountPaise = 19170;
    await expect(f.service.confirmPhonePePayment(f.effect)).resolves.toBe(true);
    expect(f.repository.confirmPhonePePayment).toHaveBeenCalledWith(
      f.effect,
      OrderStatus.PENDING,
      PaymentMethod.PARTIAL_COD,
      PaymentStatus.PARTIALLY_PAID,
    );
    expect(f.order.payment.codAmount).toBe(447.3);
  });
});
