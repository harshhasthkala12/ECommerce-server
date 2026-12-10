import { PhonePeConfig } from '../modules/payments/interfaces/phonepe.interface';
import { MailConfig } from '../modules/notifications/interfaces/mail.interface';
import { PAYMENT_MAX_ATTEMPTS } from '../modules/payments/constants/payment.constants';
import {
  PhonePeEnvironment,
  PhonePeWebhookAuthMode,
} from '../modules/payments/enums/phonepe.enum';
import {
  PHONEPE_HTTP_TIMEOUT_MS,
  PHONEPE_PAYMENT_EXPIRY_SECONDS,
} from '../modules/payments/constants/phonepe.constants';

export interface ApplicationConfig {
  port: number;
  nodeEnv: string;
  frontendOrigins: string[];
  orderAccessSecret: string;
  phonepe: PhonePeConfig;
  database: {
    uri: string;
    connectTimeoutMs: number;
    socketTimeoutMs: number;
    serverSelectionTimeoutMs: number;
    retryAttempts: number;
    retryDelayMs: number;
    minPoolSize: number;
    maxPoolSize: number;
    maxIdleTimeMs: number;
    waitQueueTimeoutMs: number;
  };
  firebase: {
    projectId: string;
    clientEmail: string;
    privateKey: string;
    storageBucket: string;
  };
  mail: MailConfig;
}

export default (): ApplicationConfig => ({
  port: Number(process.env.PORT),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  frontendOrigins: [
    'https://harshhasthkala--harsh-hasthkala-c2d79.asia-southeast1.hosted.app',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'https://harshhasthkala.com',
  ],
  orderAccessSecret: process.env.ORDER_ACCESS_SECRET ?? '',
  phonepe: {
    environment: process.env.PHONEPE_ENV as PhonePeEnvironment,
    clientId: process.env.PHONEPE_CLIENT_ID ?? '',
    clientSecret: process.env.PHONEPE_CLIENT_SECRET ?? '',
    clientVersion: process.env.PHONEPE_CLIENT_VERSION ?? '1',
    webhook: {
      authMode: (process.env.PHONEPE_WEBHOOK_AUTH_MODE ??
        PhonePeWebhookAuthMode.SHA) as PhonePeWebhookAuthMode,
      username: process.env.PHONEPE_WEBHOOK_USERNAME,
      password: process.env.PHONEPE_WEBHOOK_PASSWORD,
      keyId: process.env.PHONEPE_WEBHOOK_KEY_ID,
      secret: process.env.PHONEPE_WEBHOOK_SECRET,
    },
    redirectUrlBase: process.env.PHONEPE_REDIRECT_URL_BASE ?? '',
    paymentExpirySeconds: Number(
      process.env.PHONEPE_PAYMENT_EXPIRY_SECONDS ??
        PHONEPE_PAYMENT_EXPIRY_SECONDS,
    ),
    httpTimeoutMs: Number(
      process.env.PHONEPE_HTTP_TIMEOUT_MS ?? PHONEPE_HTTP_TIMEOUT_MS,
    ),
    maxAttempts: Number(
      process.env.PHONEPE_MAX_ATTEMPTS ?? PAYMENT_MAX_ATTEMPTS,
    ),
  },
  database: {
    uri: process.env.MONGODB_URI ?? '',
    connectTimeoutMs: Number(process.env.MONGODB_CONNECT_TIMEOUT_MS),
    socketTimeoutMs: Number(process.env.MONGODB_SOCKET_TIMEOUT_MS),
    serverSelectionTimeoutMs: Number(
      process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS,
    ),
    retryAttempts: Number(process.env.MONGODB_RETRY_ATTEMPTS),
    retryDelayMs: Number(process.env.MONGODB_RETRY_DELAY_MS),
    minPoolSize: Number(process.env.MONGODB_MIN_POOL_SIZE),
    maxPoolSize: Number(process.env.MONGODB_MAX_POOL_SIZE),
    maxIdleTimeMs: Number(process.env.MONGODB_MAX_IDLE_TIME_MS),
    waitQueueTimeoutMs: Number(process.env.MONGODB_WAIT_QUEUE_TIMEOUT_MS),
  },
  firebase: {
    projectId: process.env.FIREBASE_PROJECT_ID ?? '',
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL ?? '',
    privateKey: (process.env.FIREBASE_PRIVATE_KEY ?? '').replace(/\\n/g, '\n'),
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET ?? '',
  },
  mail: {
    smtp: {
      host: process.env.SMTP_HOST?.trim() || undefined,
      port: process.env.SMTP_PORT ? Number(process.env.SMTP_PORT) : undefined,
      secure:
        process.env.SMTP_SECURE !== undefined
          ? process.env.SMTP_SECURE === 'true'
          : Number(process.env.SMTP_PORT) === 465,
      user: process.env.SMTP_USER?.trim() || undefined,
      pass: process.env.SMTP_PASS || undefined,
    },
    fromName: 'Harsh Hasthkala',
    fromAddress:
      process.env.SMTP_FROM?.trim() ||
      process.env.SMTP_USER?.trim() ||
      undefined,
    adminAccount: process.env.ORDER_ADMIN_EMAIL?.trim() || undefined,
    siteUrl:
      process.env.SITE_URL?.trim() ||
      process.env.FRONTEND_URL?.trim() ||
      'http://localhost:3000',
    maxAttempts: Number(process.env.EMAIL_RETRY_MAX_ATTEMPTS ?? 5),
    leaseMs: Number(process.env.EMAIL_OUTBOX_LEASE_MS ?? 120_000),
  },
});
