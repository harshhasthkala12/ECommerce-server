import { Types } from 'mongoose';
import { OrderRepository } from './order.repository';
import {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from '../enums/order-status.enum';
import type { OrderPaymentEffect } from '../interfaces/order-payment-effect.interface';
import { OrderSchema } from '../schemas/order.schema';

describe('OrderRepository conditional PhonePe writes', () => {
  const effect: OrderPaymentEffect = {
    orderId: new Types.ObjectId(),
    orderNumber: 'ORD-20260918-000000000001',
    merchantOrderId: 'ORD-20260918-000000000001-1',
    amountPaise: 63900,
    transactionId: 'transaction-id',
    paidAt: new Date(),
  };
  const setup = () => {
    const model = {
      updateOne: jest
        .fn()
        .mockReturnValue({ exec: () => Promise.resolve({ modifiedCount: 1 }) }),
    };
    return { repository: new OrderRepository(model as never), model };
  };
  it('requires method/link/payment status/Order status/total and atomically appends timeline with payment fields', async () => {
    const f = setup();
    await f.repository.confirmPhonePePayment(effect, OrderStatus.PENDING);
    expect(f.model.updateOne).toHaveBeenCalledWith(
      {
        _id: effect.orderId,
        orderNumber: effect.orderNumber,
        status: OrderStatus.PENDING,
        'payment.method': PaymentMethod.PHONEPE,
        'payment.status': {
          $in: [PaymentStatus.PENDING, PaymentStatus.FAILED],
        },
        'payment.merchantOrderId': effect.merchantOrderId,
        'pricing.currency': 'INR',
        'pricing.grandTotal': 639,
      },
      {
        $set: {
          status: OrderStatus.CONFIRMED,
          'payment.status': PaymentStatus.PAID,
          'payment.transactionId': effect.transactionId,
          'payment.paidAt': effect.paidAt,
        },
        $push: {
          timeline: { status: OrderStatus.CONFIRMED, timestamp: effect.paidAt },
        },
      },
      { runValidators: true },
    );
  });
  it('failure only changes pending payment status on its linked pending Order', async () => {
    const f = setup();
    await f.repository.failPhonePePayment(effect);
    expect(f.model.updateOne).toHaveBeenCalledWith(
      {
        _id: effect.orderId,
        orderNumber: effect.orderNumber,
        status: OrderStatus.PENDING,
        'payment.method': PaymentMethod.PHONEPE,
        'payment.status': PaymentStatus.PENDING,
        'payment.merchantOrderId': effect.merchantOrderId,
      },
      { $set: { 'payment.status': PaymentStatus.FAILED } },
      { runValidators: true },
    );
  });
  it('adds only internal schema payment fields while preserving existing rupee validation', () => {
    expect(OrderSchema.path('payment.merchantOrderId')).toBeDefined();
    expect(OrderSchema.path('payment.paidAt')).toBeDefined();
    expect(OrderSchema.path('pricing.grandTotal').options.validate).toBe(
      Number.isSafeInteger,
    );
  });
});
