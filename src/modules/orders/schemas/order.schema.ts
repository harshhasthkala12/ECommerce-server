import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';
import {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from '../enums/order-status.enum';
import type {
  OrderAddress,
  OrderCustomer,
  OrderItem,
  OrderPayment,
  OrderPricing,
  OrderTimeline,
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
    images: [String],
    spotifyLink: String,
  },
  { _id: false },
);
const Item = new MongooseSchema<OrderItem>(
  {
    productId: { type: MongooseSchema.Types.ObjectId, required: true },
    variantId: MongooseSchema.Types.ObjectId,
    name: { type: String, required: true },
    slug: String,
    imageUrl: String,
    quantity: { type: Number, required: true, min: 1 },
    unitPrice: { type: Number, required: true, min: 0 },
    subtotal: { type: Number, required: true, min: 0 },
    attributes: { type: Map, of: String },
    customization: {
      type: ItemCustomization,
    },
  },
  { _id: false },
);
const Pricing = new MongooseSchema<OrderPricing>(
  {
    currency: { type: String, enum: ['INR'], default: 'INR' },
    subtotal: { type: Number, required: true },
    discount: { type: Number, default: 0 },
    shippingFee: { type: Number, default: 0 },
    grandTotal: { type: Number, required: true },
  },
  { _id: false },
);
const Payment = new MongooseSchema<OrderPayment>(
  {
    method: {
      type: String,
      enum: Object.values(PaymentMethod),
      required: true,
    },
    status: {
      type: String,
      enum: Object.values(PaymentStatus),
      default: PaymentStatus.PENDING,
    },
    transactionId: String,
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
  @Prop({ type: [Item], required: true }) items!: OrderItem[];
  @Prop({ type: Pricing, required: true }) pricing!: OrderPricing;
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
