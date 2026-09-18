import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { NewWebhookEvent } from '../interfaces/payment.interface';
import {
  WebhookEvent,
  WebhookEventDocument,
} from '../schemas/webhook-event.schema';

@Injectable()
export class WebhookEventRepository {
  constructor(
    @InjectModel(WebhookEvent.name)
    private readonly model: Model<WebhookEventDocument>,
  ) {}

  create(data: NewWebhookEvent): Promise<WebhookEventDocument> {
    // Verified webhook receipt only; the controller handles duplicate-key replay.
    return this.model.create(data);
  }

  findUnprocessedBefore(before: Date, limit: number): Promise<WebhookEvent[]> {
    return this.model
      .find({ processed: false, receivedAt: { $lte: before } })
      .select('+payload')
      .sort({ receivedAt: 1 })
      .limit(limit)
      .lean<WebhookEvent[]>()
      .exec();
  }

  findByDedupeKey(dedupeKey: string): Promise<WebhookEvent | null> {
    return this.model
      .findOne({ dedupeKey })
      .select('+payload')
      .lean<WebhookEvent>()
      .exec();
  }
  claimProcessing(
    id: Types.ObjectId,
    owner: string,
    now: Date,
    leaseUntil: Date,
  ) {
    return this.model
      .updateOne(
        {
          _id: id,
          processed: false,
          $or: [
            { processingLeaseUntil: { $exists: false } },
            { processingLeaseUntil: { $lte: now } },
          ],
        },
        { $set: { processingOwner: owner, processingLeaseUntil: leaseUntil } },
      )
      .exec();
  }

  markProcessed(id: Types.ObjectId, owner?: string) {
    return this.model
      .updateOne(
        {
          _id: id,
          processed: false,
          ...(owner ? { processingOwner: owner } : {}),
        },
        {
          $set: { processed: true },
          $unset: {
            processingError: 1,
            ...(owner ? { processingOwner: 1, processingLeaseUntil: 1 } : {}),
          },
        },
      )
      .exec();
  }

  recordProcessingError(id: Types.ObjectId, errorCode: string, owner?: string) {
    return this.model
      .updateOne(
        {
          _id: id,
          processed: false,
          ...(owner ? { processingOwner: owner } : {}),
        },
        {
          $set: { processingError: errorCode },
          ...(owner
            ? { $unset: { processingOwner: 1, processingLeaseUntil: 1 } }
            : {}),
        },
      )
      .exec();
  }
}
