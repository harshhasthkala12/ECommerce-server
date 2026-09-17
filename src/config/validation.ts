import Joi from 'joi';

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
  ORDER_SHIPPING_FEE_PAISE: number;
  ORDER_DISCOUNT_PAISE: number;
  FIREBASE_PROJECT_ID: string;
  FIREBASE_CLIENT_EMAIL: string;
  FIREBASE_PRIVATE_KEY: string;
  FIREBASE_STORAGE_BUCKET: string;
}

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
  ORDER_SHIPPING_FEE_PAISE: Joi.number()
    .integer()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER)
    .default(0),
  ORDER_DISCOUNT_PAISE: Joi.number()
    .integer()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER)
    .default(0),
  FIREBASE_PROJECT_ID: Joi.string().required(),
  FIREBASE_CLIENT_EMAIL: Joi.string().email().required(),
  FIREBASE_PRIVATE_KEY: Joi.string().required(),
  FIREBASE_STORAGE_BUCKET: Joi.string().required(),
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
    throw new Error(`Environment validation failed: ${result.error.message}`);
  }

  return result.value;
}
