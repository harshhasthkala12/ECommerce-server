import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from '../enums/order-status.enum';
import type { OrderPaymentEffect } from '../interfaces/order-payment-effect.interface';
import type { OnlinePaymentMethod } from '../utils/order-payment.util';
import {
  PAISE_PER_RUPEE,
  PARTIAL_COD_PERCENT,
  PAYMENT_PERCENT_TOTAL,
} from '../../payments/constants/payment.constants';
import { OrderQueryDto, OrderSort } from '../dto/order-query.dto';
import { Order, OrderDocument } from '../schemas/order.schema';

@Injectable()
export class OrderRepository {
  constructor(
    @InjectModel(Order.name) private readonly model: Model<OrderDocument>,
  ) {}

  create(data: Partial<Order>): Promise<OrderDocument> {
    return this.model.create(data);
  }

  async findClaimableGuestOrderIds(
    phone: string,
    session: ClientSession,
  ): Promise<Types.ObjectId[]> {
    const orders = await this.model
      .find({
        'customer.guestPhone': phone,
        'customer.customerId': { $exists: false },
      })
      .select('_id')
      .session(session)
      .lean<Array<{ _id: Types.ObjectId }>>()
      .exec();
    return orders.map((order) => order._id);
  }

  async claimGuestOrders(
    phone: string,
    customerId: Types.ObjectId,
    orderIds: Types.ObjectId[],
    session: ClientSession,
  ): Promise<number> {
    if (!orderIds.length) return 0;
    const result = await this.model
      .updateMany(
        {
          _id: { $in: orderIds },
          'customer.guestPhone': phone,
          'customer.customerId': { $exists: false },
        },
        { $set: { 'customer.customerId': customerId } },
        { session, runValidators: true },
      )
      .exec();
    return result.modifiedCount;
  }

  findByIdempotency(
    accessTokenHash: string,
    idempotencyKeyHash: string,
  ): Promise<Order | null> {
    return this.model
      .findOne({ accessTokenHash, idempotencyKeyHash })
      .select('+accessTokenHash +idempotencyKeyHash +requestFingerprint')
      .lean<Order>()
      .exec();
  }
  findAuthorized(
    orderNumber: string,
    accessTokenHash: string,
  ): Promise<Order | null> {
    return this.model
      .findOne({ orderNumber, accessTokenHash })
      .lean<Order>()
      .exec();
  }

  /** Trusted recovery only: public access always goes through findAuthorized. */
  findForPayment(id: Types.ObjectId): Promise<Order | null> {
    return this.model.findOne({ _id: id }).lean<Order>().exec();
  }

  linkPhonePeAttempt(
    effect: OrderPaymentEffect,
    paymentMethod: OnlinePaymentMethod,
  ) {
    return this.model
      .updateOne(
        {
          _id: effect.orderId,
          orderNumber: effect.orderNumber,
          status: OrderStatus.PENDING,
          'payment.method': paymentMethod,
          'payment.status': {
            $in: [PaymentStatus.PENDING, PaymentStatus.FAILED],
          },
          'pricing.currency': 'INR',
          'pricing.grandTotal': this.grandTotal(effect, paymentMethod),
        },
        {
          $set: {
            'payment.merchantOrderId': effect.merchantOrderId,
            'payment.status': PaymentStatus.PENDING,
          },
        },
        { runValidators: true },
      )
      .exec();
  }

  confirmPhonePePayment(
    effect: OrderPaymentEffect,
    expectedStatus: OrderStatus,
    paymentMethod: OnlinePaymentMethod,
    paymentStatus: PaymentStatus,
  ) {
    return this.model
      .updateOne(
        {
          _id: effect.orderId,
          orderNumber: effect.orderNumber,
          status: expectedStatus,
          'payment.method': paymentMethod,
          'payment.status': {
            $in: [PaymentStatus.PENDING, PaymentStatus.FAILED],
          },
          'payment.merchantOrderId': effect.merchantOrderId,
          'pricing.currency': 'INR',
          'pricing.grandTotal': this.grandTotal(effect, paymentMethod),
        },
        {
          $set: {
            status: OrderStatus.CONFIRMED,
            'payment.status': paymentStatus,
            'payment.transactionId': effect.transactionId,
            'payment.paidAt': effect.paidAt,
          },
          $push: {
            timeline: {
              status: OrderStatus.CONFIRMED,
              timestamp: effect.paidAt,
            },
          },
        },
        { runValidators: true },
      )
      .exec();
  }

  failPhonePePayment(
    effect: OrderPaymentEffect,
    paymentMethod: OnlinePaymentMethod,
  ) {
    return this.model
      .updateOne(
        {
          _id: effect.orderId,
          orderNumber: effect.orderNumber,
          status: OrderStatus.PENDING,
          'payment.method': paymentMethod,
          'payment.status': PaymentStatus.PENDING,
          'payment.merchantOrderId': effect.merchantOrderId,
        },
        { $set: { 'payment.status': PaymentStatus.FAILED } },
        { runValidators: true },
      )
      .exec();
  }

  private grandTotal(
    effect: OrderPaymentEffect,
    paymentMethod: OnlinePaymentMethod,
  ): number {
    return paymentMethod === PaymentMethod.PARTIAL_COD
      ? (effect.amountPaise * PAYMENT_PERCENT_TOTAL) /
          (PARTIAL_COD_PERCENT * PAISE_PER_RUPEE)
      : effect.amountPaise / PAISE_PER_RUPEE;
  }
  async list(
    accessTokenHash: string,
    query: OrderQueryDto,
  ): Promise<{ items: Order[]; total: number }> {
    const filter = {
      accessTokenHash,
      ...(query.status ? { status: query.status } : {}),
    };
    const [items, total] = await Promise.all([
      this.model
        .find(filter)
        .sort({ createdAt: query.sort === OrderSort.OLDEST ? 1 : -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean<Order[]>()
        .exec(),
      this.model.countDocuments(filter).exec(),
    ]);
    return { items, total };
  }
}
