import { Types } from 'mongoose';
import {
  LEGACY_PHONEPE_PAYMENT_METHOD,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from '../enums/order-status.enum';

export interface OrderCustomer {
  customerId?: Types.ObjectId;
  guestPhone?: string;
  guestEmail?: string;
  customerName: string;
}
export interface OrderAddress {
  fullName: string;
  phone: string;
  email?: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  landmark?: string;
}
export interface OrderItemCustomization {
  text?: string;
  image?: string;
  spotifyLink?: string;
}
export interface OrderItem {
  variantSnapshot: OrderVariantSnapshot;
  quantity: number;
  subtotal: number;
  customization?: OrderItemCustomization;
}
export interface OrderVariantSnapshot {
  sku: string;
  name: string;
  /** Captured unit price in integer INR rupees. */
  price: number;
  attributes: Record<string, string>;
  imageUrl?: string;
}

/** Read-only ID snapshots created before SKU checkout; no database rewrite required. */
export interface LegacyVariantOrderItem extends Omit<
  OrderItem,
  'variantSnapshot'
> {
  variantSnapshot: Omit<OrderVariantSnapshot, 'sku'> & {
    variantId: Types.ObjectId;
  };
}

/** Read-only pre-refactor records; never re-create these from current catalog data. */
export interface LegacyOrderItem {
  productId: Types.ObjectId;
  variantId?: Types.ObjectId;
  name: string;
  slug?: string;
  imageUrl?: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  attributes?: Record<string, string>;
  customization?: { text?: string; images?: string[]; spotifyLink?: string };
}
export interface OrderPricing {
  currency: 'INR';
  subtotal: number;
  discount: number;
  shippingFee: number;
  grandTotal: number;
}
export interface AppliedDiscount {
  discountId: string;
  title: string;
  discountMode: 'FLAT' | 'UPTO';
  discountType: 'AMOUNT' | 'PERCENTAGE';
  value: number;
}
export interface OrderPayment {
  method: PaymentMethod | typeof LEGACY_PHONEPE_PAYMENT_METHOD;
  status: PaymentStatus;
  /** Persisted INR amount charged online. */
  onlineAmount?: number;
  /** Persisted INR amount remaining for cash on delivery. */
  codAmount?: number;
  transactionId?: string;
  merchantOrderId?: string;
  paidAt?: Date;
}
export interface OrderTimeline {
  status: OrderStatus;
  timestamp: Date;
}
