import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { PhonePeWebhookAuthMode } from '../enums/phonepe.enum';

@Schema({
  collection: 'payment_webhook_events',
  timestamps: true,
  versionKey: false,
})
export class WebhookEvent {
  _id!: Types.ObjectId;
  @Prop({ required: true, immutable: true }) dedupeKey!: string;
  @Prop({ required: true, immutable: true }) event!: string;
  @Prop({ type: MongooseSchema.Types.Mixed, required: true, select: false })
  payload!: Record<string, unknown>;
  @Prop({
    type: String,
    enum: Object.values(PhonePeWebhookAuthMode),
    required: true,
  })
  signatureMode!: PhonePeWebhookAuthMode;
  @Prop({ default: false, required: true }) processed!: boolean;
  // Store a sanitized code, never a provider body, signature, or exception stack.
  @Prop() processingError?: string;
  @Prop({ select: false }) processingOwner?: string;
  @Prop() processingLeaseUntil?: Date;
  @Prop({ required: true, immutable: true }) receivedAt!: Date;
  createdAt!: Date;
  updatedAt!: Date;
}

export type WebhookEventDocument = HydratedDocument<WebhookEvent>;
export const WebhookEventSchema = SchemaFactory.createForClass(WebhookEvent);
WebhookEventSchema.index(
  { dedupeKey: 1 },
  { unique: true, name: 'payment_webhook_dedupe_unique' },
);
WebhookEventSchema.index(
  { processed: 1, receivedAt: 1 },
  { name: 'payment_webhook_processing' },
);
// No automatic audit deletion. Retention/TTL requires an explicit operational policy.
