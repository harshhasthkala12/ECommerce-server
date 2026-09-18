export const PHONEPE_HEADERS = {
  authorization: 'authorization',
  checksumKeyId: 'x-phonepe-checksum-key-id',
  checksumSignature: 'x-phonepe-checksum-signature',
} as const;

export const PHONEPE_EVENTS = {
  completed: 'checkout.order.completed',
  failed: 'checkout.order.failed',
} as const;

export const PHONEPE_PAYMENT_EXPIRY_SECONDS = 900;
export const PHONEPE_HTTP_TIMEOUT_MS = 15_000;
