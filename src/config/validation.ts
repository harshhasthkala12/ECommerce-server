import Joi from 'joi';
import { PAYMENT_MAX_ATTEMPTS } from '../modules/payments/constants/payment.constants';
import {
  PhonePeEnvironment,
  PhonePeWebhookAuthMode,
} from '../modules/payments/enums/phonepe.enum';
import {
  PHONEPE_HTTP_TIMEOUT_MS,
  PHONEPE_PAYMENT_EXPIRY_SECONDS,
} from '../modules/payments/constants/phonepe.constants';

interface EnvironmentVariables {
  PORT: number;
  NODE_ENV: 'development' | 'test' | 'production';
  MONGODB_URI: string;
  MONGODB_CONNECT_TIMEOUT_MS: number;
  MONGODB_SOCKET_TIMEOUT_MS: number;
  MONGODB_SERVER_SELECTION_TIMEOUT_MS: number;
  MONGODB_RETRY_ATTEMPTS: number;
  MONGODB_RETRY_DELAY_MS: number;
  MONGODB_MIN_POOL_SIZE: number;
  MONGODB_MAX_POOL_SIZE: number;
  MONGODB_MAX_IDLE_TIME_MS: number;
  MONGODB_WAIT_QUEUE_TIMEOUT_MS: number;
  FRONTEND_URL: string;
  ORDER_ACCESS_SECRET: string;
  FIREBASE_PROJECT_ID: string;
  FIREBASE_CLIENT_EMAIL: string;
  FIREBASE_PRIVATE_KEY: string;
  FIREBASE_STORAGE_BUCKET: string;
  PHONEPE_ENV: PhonePeEnvironment;
  PHONEPE_CLIENT_ID: string;
  PHONEPE_CLIENT_SECRET: string;
  PHONEPE_CLIENT_VERSION: string;
  PHONEPE_WEBHOOK_AUTH_MODE: PhonePeWebhookAuthMode;
  PHONEPE_WEBHOOK_USERNAME?: string;
  PHONEPE_WEBHOOK_PASSWORD?: string;
  PHONEPE_WEBHOOK_KEY_ID?: string;
  PHONEPE_WEBHOOK_SECRET?: string;
  PHONEPE_REDIRECT_URL_BASE: string;
  PHONEPE_PAYMENT_EXPIRY_SECONDS: number;
  PHONEPE_HTTP_TIMEOUT_MS: number;
  PHONEPE_MAX_ATTEMPTS: number;
  SMTP_HOST?: string;
  SMTP_PORT?: number;
  SMTP_SECURE?: boolean;
  SMTP_USER?: string;
  SMTP_PASS?: string;
  SMTP_FROM?: string;
  ORDER_ADMIN_EMAIL?: string;
  SITE_URL?: string;
  EMAIL_RETRY_MAX_ATTEMPTS: number;
  EMAIL_OUTBOX_LEASE_MS: number;
}

const credential = Joi.string().pattern(/\S/).messages({
  'string.pattern.base': '{{#label}} must contain a non-whitespace character',
});

const environmentSchema = Joi.object<EnvironmentVariables>({
  PORT: Joi.number().port().required(),
  NODE_ENV: Joi.string().valid('development', 'test', 'production').required(),
  MONGODB_URI: Joi.string()
    .pattern(/^mongodb(?:\+srv)?:\/\//)
    .required(),
  MONGODB_CONNECT_TIMEOUT_MS: Joi.number().integer().positive().default(10_000),
  MONGODB_SOCKET_TIMEOUT_MS: Joi.number().integer().positive().default(45_000),
  MONGODB_SERVER_SELECTION_TIMEOUT_MS: Joi.number()
    .integer()
    .positive()
    .default(10_000),
  MONGODB_RETRY_ATTEMPTS: Joi.number().integer().min(0).default(5),
  MONGODB_RETRY_DELAY_MS: Joi.number().integer().positive().default(2_000),
  MONGODB_MIN_POOL_SIZE: Joi.number().integer().min(0).default(0),
  MONGODB_MAX_POOL_SIZE: Joi.number().integer().positive().default(10),
  MONGODB_MAX_IDLE_TIME_MS: Joi.number().integer().positive().default(60_000),
  MONGODB_WAIT_QUEUE_TIMEOUT_MS: Joi.number()
    .integer()
    .positive()
    .default(5_000),
  FRONTEND_URL: Joi.string().required(),
  ORDER_ACCESS_SECRET: Joi.string().min(32).required(),
  FIREBASE_PROJECT_ID: Joi.string().required(),
  FIREBASE_CLIENT_EMAIL: Joi.string().email().required(),
  FIREBASE_PRIVATE_KEY: Joi.string().required(),
  FIREBASE_STORAGE_BUCKET: Joi.string().required(),
  PHONEPE_ENV: Joi.string()
    .valid(...Object.values(PhonePeEnvironment))
    .required(),
  PHONEPE_CLIENT_ID: credential.required(),
  PHONEPE_CLIENT_SECRET: credential.required(),
  PHONEPE_CLIENT_VERSION: Joi.string()
    .pattern(/^[1-9]\d*$/)
    .default('1'),
  PHONEPE_WEBHOOK_AUTH_MODE: Joi.string()
    .valid(...Object.values(PhonePeWebhookAuthMode))
    .default(PhonePeWebhookAuthMode.SHA),
  PHONEPE_WEBHOOK_USERNAME: credential.when('PHONEPE_WEBHOOK_AUTH_MODE', {
    is: PhonePeWebhookAuthMode.SHA,
    then: Joi.required(),
  }),
  PHONEPE_WEBHOOK_PASSWORD: credential
    .min(16)
    .when('PHONEPE_WEBHOOK_AUTH_MODE', {
      is: PhonePeWebhookAuthMode.SHA,
      then: Joi.required(),
    }),
  PHONEPE_WEBHOOK_KEY_ID: Joi.string()
    .max(128)
    .pattern(/^[A-Za-z0-9_-]+$/)
    .when('PHONEPE_WEBHOOK_AUTH_MODE', {
      is: PhonePeWebhookAuthMode.HMAC,
      then: Joi.required(),
    }),
  PHONEPE_WEBHOOK_SECRET: credential.when('PHONEPE_WEBHOOK_AUTH_MODE', {
    is: PhonePeWebhookAuthMode.HMAC,
    then: Joi.required(),
  }),
  PHONEPE_REDIRECT_URL_BASE: Joi.string()
    .uri({ scheme: ['https'] })
    .when('NODE_ENV', {
      is: 'development',
      then: Joi.string().uri({ scheme: ['https', 'http'] }),
    })
    .required()
    .custom((value: string, helpers) => {
      const url = new URL(value);
      const variables = (
        helpers.state.ancestors as unknown[]
      )[0] as EnvironmentVariables;
      if (
        url.username ||
        url.password ||
        (variables.PHONEPE_ENV === PhonePeEnvironment.PRODUCTION &&
          url.protocol !== 'https:')
      )
        return helpers.error('any.invalid');
      return value;
    }),
  PHONEPE_PAYMENT_EXPIRY_SECONDS: Joi.number()
    .integer()
    .min(300)
    .max(3600)
    .default(PHONEPE_PAYMENT_EXPIRY_SECONDS),
  PHONEPE_HTTP_TIMEOUT_MS: Joi.number()
    .integer()
    .positive()
    .max(60_000)
    .default(PHONEPE_HTTP_TIMEOUT_MS),
  PHONEPE_MAX_ATTEMPTS: Joi.number()
    .integer()
    .min(1)
    .max(1000)
    .default(PAYMENT_MAX_ATTEMPTS),
  SMTP_HOST: credential.optional(),
  SMTP_PORT: Joi.number().integer().min(1).max(65_535).optional(),
  SMTP_SECURE: Joi.boolean().optional(),
  SMTP_USER: credential.optional(),
  SMTP_PASS: Joi.string().min(1).optional(),
  SMTP_FROM: Joi.string().email().optional(),
  ORDER_ADMIN_EMAIL: Joi.string().email().optional(),
  SITE_URL: Joi.string()
    .uri({ scheme: ['https', 'http'] })
    .optional(),
  EMAIL_RETRY_MAX_ATTEMPTS: Joi.number().integer().min(1).max(20).default(5),
  EMAIL_OUTBOX_LEASE_MS: Joi.number()
    .integer()
    .min(10_000)
    .max(900_000)
    .default(120_000),
}).unknown(true);

export function validateEnvironment(
  config: Record<string, unknown>,
): EnvironmentVariables {
  const result: Joi.ValidationResult<EnvironmentVariables> =
    environmentSchema.validate(config, {
      abortEarly: false,
      convert: true,
    });

  if (result.error) {
    // Joi messages can include offending values. Report only paths and rule codes.
    const failures = result.error.details
      .map((detail) => `${detail.path.join('.')} (${detail.type})`)
      .join('; ');
    throw new Error(`Environment validation failed: ${failures}`);
  }

  return result.value;
}
