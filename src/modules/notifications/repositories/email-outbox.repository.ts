import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { EmailOutboxStatus, EmailOutboxType } from '../enums/email-outbox.enum';
import {
  EmailOutbox,
  EmailOutboxDocument,
} from '../schemas/email-outbox.schema';

@Injectable()
export class EmailOutboxRepository {
  constructor(
    @InjectModel(EmailOutbox.name)
    private readonly model: Model<EmailOutboxDocument>,
  ) {}

  async ensureOrderConfirmation(
    orderId: Types.ObjectId,
    orderNumber: string,
    paymentMethod: string,
    maxAttempts: number,
    now = new Date(),
  ): Promise<EmailOutbox> {
    try {
      const entry = await this.model
        .findOneAndUpdate(
          { orderId, type: EmailOutboxType.ORDER_CONFIRMATION },
          {
            $setOnInsert: {
              orderId,
              orderNumber,
              type: EmailOutboxType.ORDER_CONFIRMATION,
              paymentMethod,
              status: EmailOutboxStatus.PENDING,
              attempts: 0,
              maxAttempts,
              nextAttemptAt: now,
            },
          },
          { upsert: true, returnDocument: 'after' },
        )
        .lean<EmailOutbox>()
        .exec();
      if (entry) return entry;
    } catch (error: unknown) {
      if (!this.isDuplicateKey(error)) throw error;
    }

    const existing = await this.findByOrderIdAndType(
      orderId,
      EmailOutboxType.ORDER_CONFIRMATION,
    );
    if (!existing) {
      throw new Error('Failed to load or insert email outbox record');
    }
    return existing;
  }

  findByOrderIdAndType(
    orderId: Types.ObjectId,
    type: EmailOutboxType,
  ): Promise<EmailOutbox | null> {
    return this.model.findOne({ orderId, type }).lean<EmailOutbox>().exec();
  }

  findDue(now = new Date(), limit = 50): Promise<EmailOutbox[]> {
    return this.model
      .find({
        $or: [
          {
            status: {
              $in: [EmailOutboxStatus.PENDING, EmailOutboxStatus.RETRY],
            },
            nextAttemptAt: { $lte: now },
            $or: [
              { leaseUntil: { $exists: false } },
              { leaseUntil: { $lte: now } },
            ],
          },
          {
            status: EmailOutboxStatus.PROCESSING,
            leaseUntil: { $lte: now },
          },
        ],
      })
      .sort({ nextAttemptAt: 1, createdAt: 1 })
      .limit(limit)
      .lean<EmailOutbox[]>()
      .exec();
  }

  claimProcessing(
    id: Types.ObjectId,
    owner: string,
    now: Date,
    leaseUntil: Date,
  ): Promise<EmailOutbox | null> {
    return this.model
      .findOneAndUpdate(
        {
          _id: id,
          $or: [
            {
              status: {
                $in: [EmailOutboxStatus.PENDING, EmailOutboxStatus.RETRY],
              },
              nextAttemptAt: { $lte: now },
              $or: [
                { leaseUntil: { $exists: false } },
                { leaseUntil: { $lte: now } },
              ],
            },
            {
              status: EmailOutboxStatus.PROCESSING,
              leaseUntil: { $lte: now },
            },
          ],
        },
        {
          $set: {
            status: EmailOutboxStatus.PROCESSING,
            leaseOwner: owner,
            leaseUntil,
          },
        },
        { returnDocument: 'after' },
      )
      .lean<EmailOutbox>()
      .exec();
  }

  markCustomerSent(id: Types.ObjectId, owner: string, sentAt: Date) {
    return this.model
      .updateOne(
        {
          _id: id,
          status: EmailOutboxStatus.PROCESSING,
          leaseOwner: owner,
        },
        { $set: { customerSentAt: sentAt } },
      )
      .exec();
  }

  markAdminSent(id: Types.ObjectId, owner: string, sentAt: Date) {
    return this.model
      .updateOne(
        {
          _id: id,
          status: EmailOutboxStatus.PROCESSING,
          leaseOwner: owner,
        },
        { $set: { adminSentAt: sentAt } },
      )
      .exec();
  }

  markSent(id: Types.ObjectId, owner: string, sentAt: Date) {
    return this.model
      .updateOne(
        {
          _id: id,
          status: EmailOutboxStatus.PROCESSING,
          leaseOwner: owner,
        },
        {
          $set: { status: EmailOutboxStatus.SENT, sentAt },
          $unset: { leaseOwner: 1, leaseUntil: 1, lastErrorCode: 1 },
        },
      )
      .exec();
  }

  recordFailure(
    id: Types.ObjectId,
    owner: string,
    attempts: number,
    status: EmailOutboxStatus.RETRY | EmailOutboxStatus.DEAD_LETTER,
    nextAttemptAt: Date,
    lastErrorCode: string,
  ) {
    return this.model
      .updateOne(
        {
          _id: id,
          status: EmailOutboxStatus.PROCESSING,
          leaseOwner: owner,
        },
        {
          $set: { attempts, status, nextAttemptAt, lastErrorCode },
          $unset: { leaseOwner: 1, leaseUntil: 1 },
        },
      )
      .exec();
  }

  private isDuplicateKey(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: number }).code === 11000
    );
  }
}
