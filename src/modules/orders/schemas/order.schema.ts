import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';
import {
  LEGACY_PHONEPE_PAYMENT_METHOD,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from '../enums/order-status.enum';
import type {
  OrderAddress,
  AppliedDiscount,
  OrderCustomer,
  OrderItem,
  OrderPayment,
  OrderPricing,
  OrderTimeline,
  OrderVariantSnapshot,
  LegacyOrderItem,
} from '../interfaces/order.interface';

const Address = new MongooseSchema<OrderAddress>(
  {
    fullName: { type: String, required: true },
    phone: { type: String, required: true },
    email: String,
    addressLine1: { type: String, required: true },
    addressLine2: String,
    city: { type: String, required: true },
    state: { type: String, required: true },
    postalCode: { type: String, required: true },
    country: { type: String, required: true },
    landmark: String,
  },
  { _id: false },
);
const Customer = new MongooseSchema<OrderCustomer>(
  {
    customerId: { type: MongooseSchema.Types.ObjectId },
    guestPhone: String,
    guestEmail: String,
    customerName: { type: String, required: true },
  },
  { _id: false },
);
const ItemCustomization = new MongooseSchema(
  {
    text: String,
    image: String,
    spotifyLink: String,
  },
  { _id: false },
);
const Item = new MongooseSchema<OrderItem>(
  {
    variantSnapshot: {
      type: new MongooseSchema<OrderVariantSnapshot>(
        {
          sku: { type: String, required: true },
          name: { type: String, required: true },
          price: {
            type: Number,
            required: true,
            min: 0,
            validate: Number.isSafeInteger,
          },
          attributes: { type: Map, of: String, required: true },
          imageUrl: String,
        },
        { _id: false },
      ),
      required: true,
    },
    quantity: {
      type: Number,
      required: true,
      min: 1,
      max: 100,
      validate: Number.isInteger,
    },
    subtotal: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
    customization: {
      type: ItemCustomization,
    },
  },
  { _id: false },
);
const Pricing = new MongooseSchema<OrderPricing>(
  {
    currency: { type: String, enum: ['INR'], default: 'INR' },
    subtotal: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
    discount: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
    shippingFee: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
    grandTotal: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
  },
  { _id: false },
);
const DiscountSnapshot = new MongooseSchema<AppliedDiscount>(
  {
    discountId: { type: String, required: true },
    title: { type: String, required: true },
    discountMode: { type: String, enum: ['FLAT', 'UPTO'], required: true },
    discountType: {
      type: String,
      enum: ['AMOUNT', 'PERCENTAGE'],
      required: true,
    },
    value: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
  },
  { _id: false },
);
const Payment = new MongooseSchema<OrderPayment>(
  {
    method: {
      type: String,
      enum: [...Object.values(PaymentMethod), LEGACY_PHONEPE_PAYMENT_METHOD],
      required: true,
    },
    status: {
      type: String,
      enum: Object.values(PaymentStatus),
      default: PaymentStatus.PENDING,
    },
    onlineAmount: {
      type: Number,
      min: 0,
      validate: (value: number) => Number.isSafeInteger(value * 100),
    },
    codAmount: {
      type: Number,
      min: 0,
      validate: (value: number) => Number.isSafeInteger(value * 100),
    },
    transactionId: String,
    merchantOrderId: String,
    paidAt: Date,
  },
  { _id: false },
);
const Timeline = new MongooseSchema<OrderTimeline>(
  {
    status: { type: String, enum: Object.values(OrderStatus), required: true },
    timestamp: { type: Date, required: true },
  },
  { _id: false },
);

@Schema({ collection: 'orders', timestamps: true, versionKey: false })
export class Order {
  _id!: import('mongoose').Types.ObjectId;

  @Prop({ required: true }) orderNumber!: string;
  @Prop({ required: true, select: false }) accessTokenHash!: string;
  @Prop({ required: true, select: false }) idempotencyKeyHash!: string;
  @Prop({ required: true, select: false }) requestFingerprint!: string;
  @Prop({ type: Customer, required: true }) customer!: OrderCustomer;
  // New writes must pass the variant-only Item schema; lean reads can include legacy records.
  @Prop({ type: [Item], required: true }) items!: Array<
    | OrderItem
    | LegacyOrderItem
    | import('../interfaces/order.interface').LegacyVariantOrderItem
  >;
  @Prop({ type: Pricing, required: true }) pricing!: OrderPricing;
  @Prop({ type: DiscountSnapshot }) appliedDiscount?: AppliedDiscount;
  @Prop({ type: Address, required: true }) shipping!: OrderAddress;
  @Prop({ type: Address, required: true }) billing!: OrderAddress;
  @Prop({ type: Payment, required: true }) payment!: OrderPayment;
  @Prop({
    type: String,
    enum: Object.values(OrderStatus),
    default: OrderStatus.PENDING,
  })
  status!: OrderStatus;
  @Prop({ type: [Timeline], required: true }) timeline!: OrderTimeline[];
  @Prop({ type: MongooseSchema.Types.Mixed, default: {} }) metadata!: Record<
    string,
    unknown
  >;
  createdAt!: Date;
  updatedAt!: Date;
}
export type OrderDocument = HydratedDocument<Order>;
export const OrderSchema = SchemaFactory.createForClass(Order);
OrderSchema.index(
  { orderNumber: 1 },
  { unique: true, name: 'order_number_unique' },
);
OrderSchema.index(
  { accessTokenHash: 1, idempotencyKeyHash: 1 },
  { unique: true, name: 'order_scope_idempotency_unique' },
);
OrderSchema.index(
  { accessTokenHash: 1, createdAt: -1 },
  { name: 'order_guest_listing' },
);
OrderSchema.index(
  { accessTokenHash: 1, status: 1, createdAt: -1 },
  { name: 'order_guest_status_listing' },
);
OrderSchema.index(
  { 'customer.customerId': 1, createdAt: -1 },
  { sparse: true, name: 'order_customer_listing' },
);
