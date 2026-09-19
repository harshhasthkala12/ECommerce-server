import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { PaymentAttemptState } from '../enums/payment-attempt-state.enum';
import {
  NewPaymentAttempt,
  PaymentAttemptUpdate,
} from '../interfaces/payment.interface';
import { Payment, PaymentDocument } from '../schemas/payment.schema';

@Injectable()
export class PaymentRepository {
  constructor(
    @InjectModel(Payment.name) private readonly model: Model<PaymentDocument>,
  ) {}

  create(data: NewPaymentAttempt): Promise<PaymentDocument> {
    // Duplicate-key errors deliberately propagate to PaymentService for race recovery.
    return this.model.create(data);
  }

  findByMerchantOrderId(merchantOrderId: string): Promise<Payment | null> {
    return this.model.findOne({ merchantOrderId }).lean<Payment>().exec();
  }

  findLatest(orderId: Types.ObjectId): Promise<Payment | null> {
    return this.model
      .findOne({ orderId })
      .sort({ attempt: -1 })
      .lean<Payment>()
      .exec();
  }

  findLatestWithToken(orderId: Types.ObjectId): Promise<Payment | null> {
    return this.model
      .findOne({ orderId })
      .select('+tokenUrl')
      .sort({ attempt: -1 })
      .lean<Payment>()
      .exec();
  }

  /** Unique active-order and ordinal indexes make insertion the atomic reservation. */
  claimDispatch(id: Types.ObjectId, now: Date) {
    return this.model
      .updateOne(
        {
          _id: id,
          state: PaymentAttemptState.CREATED,
          dispatchStartedAt: { $exists: false },
        },
        { $set: { dispatchStartedAt: now } },
        { runValidators: true },
      )
      .exec();
  }

  recordCheckout(
    id: Types.ObjectId,
    phonepeOrderId: string,
    expireAt: Date,
    tokenUrl: string,
  ) {
    return this.model
      .updateOne(
        {
          _id: id,
          state: {
            $in: [PaymentAttemptState.CREATED, PaymentAttemptState.PENDING],
          },
          $or: [{ phonepeOrderId: { $exists: false } }, { phonepeOrderId }],
        },
        {
          $set: {
            state: PaymentAttemptState.PENDING,
            phonepeOrderId,
            expireAt,
            tokenUrl,
          },
        },
        { runValidators: true },
      )
      .exec();
  }

  findRecoveryCandidates(before: Date, limit: number): Promise<Payment[]> {
    return this.model
      .find({
        $or: [
          {
            state: {
              $in: [PaymentAttemptState.CREATED, PaymentAttemptState.PENDING],
            },
            createdAt: { $lte: before },
          },
          {
            state: {
              $in: [
                PaymentAttemptState.COMPLETED,
                PaymentAttemptState.FAILED,
                PaymentAttemptState.EXPIRED,
              ],
            },
            orderApplied: { $ne: true },
          },
        ],
      })
      .sort({ createdAt: 1, _id: 1 })
      .limit(limit)
      .lean<Payment[]>()
      .exec();
  }

  markOrderApplied(id: Types.ObjectId) {
    return this.model
      .updateOne(
        {
          _id: id,
          state: {
            $in: [
              PaymentAttemptState.COMPLETED,
              PaymentAttemptState.FAILED,
              PaymentAttemptState.EXPIRED,
            ],
          },
          orderApplied: { $ne: true },
        },
        {
          $set: { orderApplied: true, active: false },
          $unset: { tokenUrl: 1 },
        },
        { runValidators: true },
      )
      .exec();
  }

  findPendingUnexpired(
    orderId: Types.ObjectId,
    now: Date,
  ): Promise<Payment | null> {
    return this.model
      .findOne({
        orderId,
        state: PaymentAttemptState.PENDING,
        expireAt: { $gt: now },
      })
      .select('+tokenUrl')
      .sort({ attempt: -1 })
      .lean<Payment>()
      .exec();
  }

  findPendingBefore(before: Date, limit: number): Promise<Payment[]> {
    return this.model
      .find({ state: PaymentAttemptState.PENDING, createdAt: { $lte: before } })
      .sort({ createdAt: 1 })
      .limit(limit)
      .lean<Payment[]>()
      .exec();
  }

  /** Compare-and-set primitive, not a business state machine or Order mutation. */
  updateIfState(
    id: Types.ObjectId,
    expectedState: PaymentAttemptState.CREATED | PaymentAttemptState.PENDING,
    update: PaymentAttemptUpdate,
  ) {
    return this.model
      .updateOne(
        { _id: id, state: expectedState },
        {
          $set: update,
          ...([
            PaymentAttemptState.COMPLETED,
            PaymentAttemptState.FAILED,
            PaymentAttemptState.EXPIRED,
          ].includes(update.state as PaymentAttemptState)
            ? { $unset: { tokenUrl: 1 } }
            : {}),
        },
        { runValidators: true },
      )
      .exec();
  }

  clearTokenUrl(id: Types.ObjectId) {
    return this.model
      .updateOne({ _id: id }, { $unset: { tokenUrl: 1 } })
      .exec();
  }
}
