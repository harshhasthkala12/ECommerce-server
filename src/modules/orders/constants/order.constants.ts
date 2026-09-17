export const ORDER_ACCESS_HEADER = 'x-order-access-token';
export const IDEMPOTENCY_HEADER = 'idempotency-key';
export const MAX_ORDER_QUANTITY = 100;
export const MAX_ORDER_ITEMS = 100;
export const ORDER_ACCESS_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const SPOTIFY_LINK_PATTERN =
  /^https:\/\/open\.spotify\.com\/(?:track|playlist)\/[A-Za-z0-9]+(?:[?#][^\s]*)?$/;
export const UPLOADED_IMAGE_URL_OPTIONS = {
  protocols: ['https'],
  require_protocol: true,
  disallow_auth: true,
};
