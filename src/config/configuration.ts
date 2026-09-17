export interface ApplicationConfig {
  port: number;
  nodeEnv: string;
  frontendOrigins: string[];
  orderAccessSecret: string;
  orderPricing: { shippingFeePaise: number; discountPaise: number };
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
}

export default (): ApplicationConfig => ({
  port: Number(process.env.PORT),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  frontendOrigins: [
    'https://harshhasthkala--harsh-hasthkala-c2d79.asia-southeast1.hosted.app',
    'http://localhost:3000',
  ],
  orderAccessSecret: process.env.ORDER_ACCESS_SECRET ?? '',
  orderPricing: {
    shippingFeePaise: Number(process.env.ORDER_SHIPPING_FEE_PAISE ?? 0),
    discountPaise: Number(process.env.ORDER_DISCOUNT_PAISE ?? 0),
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
});
