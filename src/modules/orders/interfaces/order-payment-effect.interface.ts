import type { Types } from 'mongoose';

/** Trusted internal boundary; never populated from a client payment request. */
export interface OrderPaymentEffect {
  orderId: Types.ObjectId;
  orderNumber: string;
  merchantOrderId: string;
  amountPaise: number;
  transactionId?: string;
  paidAt?: Date;
}
