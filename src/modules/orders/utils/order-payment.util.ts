import {
  PAISE_PER_RUPEE,
  PARTIAL_COD_PERCENT,
  PARTIAL_COD_REMAINING_PERCENT,
  PAYMENT_PERCENT_TOTAL,
} from '../../payments/constants/payment.constants';
import {
  LEGACY_PHONEPE_PAYMENT_METHOD,
  PaymentMethod,
  PaymentStatus,
} from '../enums/order-status.enum';

export type OnlinePaymentMethod =
  | PaymentMethod.UPI
  | PaymentMethod.PARTIAL_COD
  | typeof LEGACY_PHONEPE_PAYMENT_METHOD;
export type OrderPaymentMethod =
  PaymentMethod | typeof LEGACY_PHONEPE_PAYMENT_METHOD;

export interface OrderPaymentAmounts {
  onlineAmount: number;
  codAmount: number;
  onlineAmountPaise: number;
}

export function isOnlinePaymentMethod(
  method: OrderPaymentMethod,
): method is OnlinePaymentMethod {
  return (
    method === PaymentMethod.UPI ||
    method === PaymentMethod.PARTIAL_COD ||
    method === LEGACY_PHONEPE_PAYMENT_METHOD
  );
}

export function publicPaymentMethod(method: OrderPaymentMethod): PaymentMethod {
  return method === LEGACY_PHONEPE_PAYMENT_METHOD ? PaymentMethod.UPI : method;
}

export function completedPaymentStatus(
  method: OnlinePaymentMethod,
): PaymentStatus {
  return method === PaymentMethod.PARTIAL_COD
    ? PaymentStatus.PARTIALLY_PAID
    : PaymentStatus.PAID;
}

export function calculateOrderPaymentAmounts(
  grandTotal: number,
  method: OrderPaymentMethod,
): OrderPaymentAmounts {
  const totalPaise = grandTotal * PAISE_PER_RUPEE;
  const onlineAmountPaise =
    method === PaymentMethod.COD
      ? 0
      : method === PaymentMethod.PARTIAL_COD
        ? (totalPaise * PARTIAL_COD_PERCENT) / PAYMENT_PERCENT_TOTAL
        : totalPaise;
  const codAmountPaise =
    method === PaymentMethod.PARTIAL_COD
      ? (totalPaise * PARTIAL_COD_REMAINING_PERCENT) / PAYMENT_PERCENT_TOTAL
      : method === PaymentMethod.COD
        ? totalPaise
        : 0;
  return {
    onlineAmount: onlineAmountPaise / PAISE_PER_RUPEE,
    codAmount: codAmountPaise / PAISE_PER_RUPEE,
    onlineAmountPaise,
  };
}

export function hasConsistentSavedPaymentAmounts(
  grandTotal: number,
  method: OrderPaymentMethod,
  onlineAmount?: number,
  codAmount?: number,
): boolean {
  // Historical orders predate persisted splits and remain readable/payable.
  if (onlineAmount === undefined && codAmount === undefined) return true;
  const expected = calculateOrderPaymentAmounts(grandTotal, method);
  return (
    onlineAmount === expected.onlineAmount && codAmount === expected.codAmount
  );
}
