import {
  PhonePeEnvironment,
  PhonePeWebhookAuthMode,
} from '../enums/phonepe.enum';

export interface PhonePeConfig {
  environment: PhonePeEnvironment;
  clientId: string;
  clientSecret: string;
  clientVersion: string;
  webhook: {
    authMode: PhonePeWebhookAuthMode;
    username?: string;
    password?: string;
    keyId?: string;
    secret?: string;
  };
  redirectUrlBase: string;
  paymentExpirySeconds: number;
  httpTimeoutMs: number;
  maxAttempts: number;
}

export interface PhonePeTokenRequest {
  client_id: string;
  client_version: string;
  client_secret: string;
  grant_type: 'client_credentials';
}

export interface PhonePeTokenResponse {
  access_token: string;
  encrypted_access_token?: string;
  expires_in: number;
  /** Epoch seconds, not milliseconds. */
  issued_at: number;
  expires_at: number;
  session_expires_at?: number;
  token_type: string;
}

export type PhonePeMetaInfo = Partial<
  Record<
    `udf${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15}`,
    string
  >
>;

export type PhonePePaymentMode =
  | 'UPI_INTENT'
  | 'UPI_COLLECT'
  | 'UPI_QR'
  | 'CARD'
  | 'NET_BANKING'
  | 'CREDIT_LINE';

export interface PhonePePaymentModeOption {
  type: PhonePePaymentMode;
  cardTypes?: Array<'DEBIT_CARD' | 'CREDIT_CARD'>;
}

export type PhonePePaymentModeConfig =
  | {
      enabledPaymentModes: PhonePePaymentModeOption[];
      disabledPaymentModes?: never;
    }
  | {
      disabledPaymentModes: PhonePePaymentModeOption[];
      enabledPaymentModes?: never;
    };

export interface PhonePeCreatePaymentRequest {
  merchantOrderId: string;
  /** Integer paise. Never pass the live Order's rupee total unchanged. */
  amount: number;
  expireAfter?: number;
  paymentFlow: {
    type: 'PG_CHECKOUT';
    merchantUrls: { redirectUrl: string };
    paymentModeConfig?: PhonePePaymentModeConfig;
  };
  metaInfo?: PhonePeMetaInfo;
  prefillUserLoginDetails?: { phoneNumber: string };
}

export interface PhonePeCreatePaymentResponse {
  orderId: string;
  state: 'PENDING';
  expireAt: number;
  redirectUrl: string;
}

export interface PhonePePaymentDetail {
  transactionId?: string;
  paymentMode?: PhonePePaymentMode | (string & {});
  timestamp?: number;
  amount?: number;
  state?: string;
  errorCode?: string;
  detailedErrorCode?: string;
  rail?: {
    utr?: string;
    upiTransactionId?: string;
    vpa?: string;
    authorizationCode?: string;
    [key: string]: unknown;
  };
  instrument?: Record<string, unknown>;
  splitInstruments?: unknown[];
  [key: string]: unknown;
}

/** Compile-time shapes only; PhonePeClientService validates provider JSON at runtime. */
export interface PhonePeOrderStatusResponse {
  orderId: string;
  state: 'PENDING' | 'COMPLETED' | 'FAILED' | (string & {});
  amount: number;
  payableAmount?: number;
  feeAmount?: number;
  expireAt?: number;
  errorCode?: string;
  detailedErrorCode?: string;
  errorContext?: Record<string, unknown>;
  paymentDetails?: PhonePePaymentDetail[];
  metaInfo?: PhonePeMetaInfo;
  [key: string]: unknown;
}

export interface PhonePeWebhookBody {
  event: string;
  payload: Record<string, unknown>;
  [key: string]: unknown;
}

export interface PhonePeErrorResponse {
  code?: string;
  message?: string;
  [key: string]: unknown;
}
