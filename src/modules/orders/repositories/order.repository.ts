import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from '../enums/order-status.enum';
import type { OrderPaymentEffect } from '../interfaces/order-payment-effect.interface';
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

  linkPhonePeAttempt(effect: OrderPaymentEffect) {
    return this.model
      .updateOne(
        {
          _id: effect.orderId,
          orderNumber: effect.orderNumber,
          status: OrderStatus.PENDING,
          'payment.method': PaymentMethod.PHONEPE,
          'payment.status': {
            $in: [PaymentStatus.PENDING, PaymentStatus.FAILED],
          },
          'pricing.currency': 'INR',
          'pricing.grandTotal': effect.amountPaise / 100,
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
  ) {
    return this.model
      .updateOne(
        {
          _id: effect.orderId,
          orderNumber: effect.orderNumber,
          status: expectedStatus,
          'payment.method': PaymentMethod.PHONEPE,
          'payment.status': {
            $in: [PaymentStatus.PENDING, PaymentStatus.FAILED],
          },
          'payment.merchantOrderId': effect.merchantOrderId,
          'pricing.currency': 'INR',
          'pricing.grandTotal': effect.amountPaise / 100,
        },
        {
          $set: {
            status: OrderStatus.CONFIRMED,
            'payment.status': PaymentStatus.PAID,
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

  failPhonePePayment(effect: OrderPaymentEffect) {
    return this.model
      .updateOne(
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
      )
      .exec();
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
