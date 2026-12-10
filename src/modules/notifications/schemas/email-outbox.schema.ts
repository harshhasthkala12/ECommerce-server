import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { EmailOutboxStatus, EmailOutboxType } from '../enums/email-outbox.enum';

@Schema({ collection: 'email_outbox', timestamps: true, versionKey: false })
export class EmailOutbox {
  _id!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  orderId!: Types.ObjectId;

  @Prop({ required: true })
  orderNumber!: string;

  @Prop({
    type: String,
    enum: Object.values(EmailOutboxType),
    required: true,
  })
  type!: EmailOutboxType;

  @Prop({ required: true })
  paymentMethod!: string;

  @Prop({
    type: String,
    enum: Object.values(EmailOutboxStatus),
    default: EmailOutboxStatus.PENDING,
  })
  status!: EmailOutboxStatus;

  @Prop({ type: Number, default: 0, min: 0 })
  attempts!: number;

  @Prop({ type: Number, default: 5, min: 1 })
  maxAttempts!: number;

  @Prop({ type: Date, required: true })
  nextAttemptAt!: Date;

  @Prop({ type: Date })
  customerSentAt?: Date;

  @Prop({ type: Date })
  adminSentAt?: Date;

  @Prop({ type: Date })
  sentAt?: Date;

  @Prop({ type: String })
  leaseOwner?: string;

  @Prop({ type: Date })
  leaseUntil?: Date;

  @Prop({ type: String })
  lastErrorCode?: string;

  createdAt!: Date;
  updatedAt!: Date;
}

export type EmailOutboxDocument = HydratedDocument<EmailOutbox>;
export const EmailOutboxSchema = SchemaFactory.createForClass(EmailOutbox);

EmailOutboxSchema.index(
  { orderId: 1, type: 1 },
  { unique: true, name: 'email_outbox_order_type_unique' },
);
EmailOutboxSchema.index(
  { status: 1, nextAttemptAt: 1 },
  { name: 'email_outbox_due_retry' },
);
EmailOutboxSchema.index(
  { orderNumber: 1 },
  { name: 'email_outbox_order_number' },
);
