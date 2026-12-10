export enum EmailOutboxType {
  ORDER_CONFIRMATION = 'order_confirmation',
}

export enum EmailOutboxStatus {
  PENDING = 'pending',
  PROCESSING = 'processing',
  RETRY = 'retry',
  SENT = 'sent',
  DEAD_LETTER = 'dead_letter',
}
