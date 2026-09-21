export const ORDER_NUMBER_PATTERN = /^ORD-\d{8}-[A-F0-9]{12}$/;
export const MERCHANT_ORDER_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
export const MERCHANT_ORDER_ID_MAX_LENGTH = 63;
export const MIN_PAYMENT_AMOUNT_PAISE = 100;
export const PAISE_PER_RUPEE = 100;
export const PARTIAL_COD_PERCENT = 30;
export const PARTIAL_COD_REMAINING_PERCENT = 70;
export const PAYMENT_PERCENT_TOTAL =
  PARTIAL_COD_PERCENT + PARTIAL_COD_REMAINING_PERCENT;
export const PAYMENT_POLL_INTERVAL_MS = 3_000;
export const PAYMENT_SWEEP_AGE_MS = 5 * 60_000;
export const PAYMENT_SWEEP_LIMIT = 50;
export const PHONEPE_TOKEN_REFRESH_WINDOW_MS = 2 * 60_000;
// Match Express's existing JSON parser default; do not enlarge other API bodies.
export const PAYMENT_JSON_BODY_LIMIT_BYTES = 100 * 1024;
export const PAYMENT_MAX_ATTEMPTS = 5;
export const PAYMENT_WEBHOOK_ACK_BUDGET_MS = 2500;
export const PAYMENT_WEBHOOK_PROCESSING_LEASE_MS = 120000;
