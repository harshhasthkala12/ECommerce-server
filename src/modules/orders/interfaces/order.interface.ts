import { Types } from 'mongoose';
import {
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
  images?: string[];
  spotifyLink?: string;
}
export interface OrderItem {
  productId: Types.ObjectId;
  variantId?: Types.ObjectId;
  name: string;
  slug?: string;
  imageUrl?: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  attributes?: Record<string, string>;
  customization?: OrderItemCustomization;
}
export interface OrderPricing {
  currency: 'INR';
  subtotal: number;
  discount: number;
  shippingFee: number;
  grandTotal: number;
}
export interface OrderPayment {
  method: PaymentMethod;
  status: PaymentStatus;
  transactionId?: string;
}
export interface OrderTimeline {
  status: OrderStatus;
  timestamp: Date;
}
