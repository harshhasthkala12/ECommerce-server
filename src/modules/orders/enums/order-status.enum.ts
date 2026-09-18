export enum OrderStatus {
  PENDING = 'pending',
  CONFIRMED = 'confirmed',
  SHIPPED = 'shipped',
  DELIVERED = 'delivered',
  CANCELLED = 'cancelled',
  FAILED = 'failed',
  RETURNED = 'returned',
  REFUNDED = 'refunded',
}

export enum PaymentMethod {
  COD = 'cod',
  PARTIAL_COD = 'partial_cod',
  UPI = 'upi',
  PHONEPE = 'phonepe',
}
export enum PaymentStatus {
  PENDING = 'pending',
  PAID = 'paid',
  FAILED = 'failed',
  REFUNDED = 'refunded',
}
