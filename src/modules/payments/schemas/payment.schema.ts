import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import {
  MERCHANT_ORDER_ID_MAX_LENGTH,
  MERCHANT_ORDER_ID_PATTERN,
  MIN_PAYMENT_AMOUNT_PAISE,
  ORDER_NUMBER_PATTERN,
} from '../constants/payment.constants';
import { PaymentAttemptState } from '../enums/payment-attempt-state.enum';

@Schema({ collection: 'payments', timestamps: true, versionKey: false })
export class Payment {
  _id!: Types.ObjectId;
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Order',
    required: true,
    immutable: true,
  })
  orderId!: Types.ObjectId;
  @Prop({ required: true, match: ORDER_NUMBER_PATTERN, immutable: true })
  orderNumber!: string;
  @Prop({
    required: true,
    maxlength: MERCHANT_ORDER_ID_MAX_LENGTH,
    match: MERCHANT_ORDER_ID_PATTERN,
    immutable: true,
  })
  merchantOrderId!: string;
  @Prop({
    required: true,
    min: 1,
    validate: Number.isSafeInteger,
    immutable: true,
  })
  attempt!: number;
  /** Paise, independent of the Order's existing rupee representation. */
  @Prop({
    required: true,
    min: MIN_PAYMENT_AMOUNT_PAISE,
    validate: Number.isSafeInteger,
    immutable: true,
  })
  amount!: number;
  @Prop({
    type: String,
    enum: ['INR'],
    default: 'INR',
    required: true,
    immutable: true,
  })
  currency!: 'INR';
  @Prop({
    type: String,
    enum: Object.values(PaymentAttemptState),
    default: PaymentAttemptState.CREATED,
    required: true,
  })
  state!: PaymentAttemptState;
  @Prop() phonepeOrderId?: string;
  @Prop() expireAt?: Date;
  // Short-lived bearer capability for reuse across processes. Terminal transitions
  // erase it; never delete the payment audit row via TTL.
  @Prop({ select: false }) tokenUrl?: string;
  @Prop() paymentMode?: string;
  @Prop() transactionId?: string;
  @Prop() utr?: string;
  @Prop() errorCode?: string;
  @Prop() detailedErrorCode?: string;
  @Prop({ type: MongooseSchema.Types.Mixed, select: false })
  lastProviderSnapshot?: Record<string, unknown>;
  @Prop() reconciledAt?: Date;
  // Keep the unique reservation until the corresponding Order effect is durable.
  @Prop({ default: true, required: true }) active!: boolean;
  @Prop({ default: false, required: true }) orderApplied!: boolean;
  @Prop() dispatchStartedAt?: Date;
  @Prop() completedAt?: Date;
  createdAt!: Date;
  updatedAt!: Date;
}

export type PaymentDocument = HydratedDocument<Payment>;
export const PaymentSchema = SchemaFactory.createForClass(Payment);
PaymentSchema.index(
  { merchantOrderId: 1 },
  { unique: true, name: 'payment_merchant_order_id_unique' },
);
PaymentSchema.index(
  { orderId: 1, attempt: 1 },
  { unique: true, name: 'payment_order_attempt_unique' },
);
PaymentSchema.index(
  { orderNumber: 1, createdAt: -1 },
  { name: 'payment_order_listing' },
);
PaymentSchema.index(
  { state: 1, createdAt: 1 },
  { name: 'payment_state_reconcile' },
);
PaymentSchema.index(
  { orderId: 1 },
  {
    unique: true,
    partialFilterExpression: { active: true },
    name: 'payment_one_active_order_unique',
  },
);
PaymentSchema.index(
  { orderApplied: 1, state: 1, createdAt: 1 },
  { name: 'payment_order_recovery' },
);
