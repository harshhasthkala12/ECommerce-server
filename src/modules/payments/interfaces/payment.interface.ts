import { Types } from 'mongoose';
import { PaymentAttemptState } from '../enums/payment-attempt-state.enum';
import { PhonePeWebhookAuthMode } from '../enums/phonepe.enum';
import { PaymentStatus } from '../../orders/enums/order-status.enum';

export interface NewPaymentAttempt {
  orderId: Types.ObjectId;
  orderNumber: string;
  merchantOrderId: string;
  attempt: number;
  /** Integer paise; PaymentService converts the saved Order grandTotal from rupees once. */
  amount: number;
  currency: 'INR';
}

/** Fields allowed in a guarded persistence update; identity and money are immutable. */
export interface PaymentAttemptUpdate {
  state?: PaymentAttemptState;
  phonepeOrderId?: string;
  expireAt?: Date;
  tokenUrl?: string;
  paymentMode?: string;
  transactionId?: string;
  utr?: string;
  errorCode?: string;
  detailedErrorCode?: string;
  lastProviderSnapshot?: Record<string, unknown>;
  reconciledAt?: Date;
  completedAt?: Date;
}

export type ReconciliationPath = 'poll' | 'webhook' | 'sweep';

/** Allowlisted value for HTTP mappers; no provider transaction details. */
export interface PaymentAttemptResult {
  merchantOrderId: string;
  attempt: number;
  state: PaymentAttemptState;
  /** Canonical Order payment status; additive to the provider-attempt state. */
  paymentStatus: PaymentStatus;
  amount: number;
  currency: 'INR';
  expireAt?: Date;
  tokenUrl?: string;
  pollIntervalMs: number;
}

export interface NewWebhookEvent {
  dedupeKey: string;
  event: string;
  payload: Record<string, unknown>;
  signatureMode: PhonePeWebhookAuthMode;
  receivedAt: Date;
}
