import configuration from './configuration';
import { validateEnvironment } from './validation';

function environment(): Record<string, unknown> {
  return {
    NODE_ENV: 'test',
    PORT: 8080,
    MONGODB_URI: 'mongodb://127.0.0.1/test',
    FRONTEND_URL: 'https://example.com',
    ORDER_ACCESS_SECRET: 'test-order-secret-not-for-production-12345',
    FIREBASE_PROJECT_ID: 'test',
    FIREBASE_CLIENT_EMAIL: 'test@example.com',
    FIREBASE_PRIVATE_KEY: 'test-private-key',
    FIREBASE_STORAGE_BUCKET: 'test-bucket',
    PHONEPE_ENV: 'sandbox',
    PHONEPE_CLIENT_ID: 'test-client',
    PHONEPE_CLIENT_SECRET: 'test-client-secret',
    PHONEPE_WEBHOOK_USERNAME: 'test-webhook',
    PHONEPE_WEBHOOK_PASSWORD: 'test-webhook-password',
    PHONEPE_REDIRECT_URL_BASE: 'https://example.com/payment/status',
  };
}

describe('PhonePe startup configuration', () => {
  it('defaults to SHA and bounded expiry/timeout without changing credential bytes', () => {
    const result = validateEnvironment({
      ...environment(),
      PHONEPE_CLIENT_SECRET: ' exact-secret ',
    });
    expect(result).toMatchObject({
      PHONEPE_CLIENT_SECRET: ' exact-secret ',
      PHONEPE_CLIENT_VERSION: '1',
      PHONEPE_WEBHOOK_AUTH_MODE: 'sha',
      PHONEPE_PAYMENT_EXPIRY_SECONDS: 900,
      PHONEPE_HTTP_TIMEOUT_MS: 15000,
      PHONEPE_MAX_ATTEMPTS: 5,
    });
  });

  it.each([
    'PHONEPE_ENV',
    'PHONEPE_CLIENT_ID',
    'PHONEPE_CLIENT_SECRET',
    'PHONEPE_WEBHOOK_USERNAME',
    'PHONEPE_WEBHOOK_PASSWORD',
    'PHONEPE_REDIRECT_URL_BASE',
  ])('fails startup when %s is missing', (key) => {
    const input = environment();
    delete input[key];
    expect(() => validateEnvironment(input)).toThrow(key);
  });

  it.each([
    { PHONEPE_ENV: 'live' },
    { PHONEPE_CLIENT_ID: '' },
    { PHONEPE_CLIENT_SECRET: '   ' },
    { PHONEPE_WEBHOOK_PASSWORD: 'short' },
    { PHONEPE_WEBHOOK_AUTH_MODE: 'none' },
    { PHONEPE_PAYMENT_EXPIRY_SECONDS: 299 },
    { PHONEPE_PAYMENT_EXPIRY_SECONDS: 3601 },
    { PHONEPE_PAYMENT_EXPIRY_SECONDS: 300.5 },
    { PHONEPE_HTTP_TIMEOUT_MS: 0 },
    { PHONEPE_HTTP_TIMEOUT_MS: 1.5 },
    { PHONEPE_HTTP_TIMEOUT_MS: 2147483648 },
    { PHONEPE_HTTP_TIMEOUT_MS: 60001 },
    { PHONEPE_CLIENT_VERSION: 'not-a-version' },
    { PHONEPE_CLIENT_VERSION: '0' },
    { PHONEPE_CLIENT_VERSION: '1.5' },
    { PHONEPE_WEBHOOK_KEY_ID: 'x'.repeat(129) },
    {
      PHONEPE_REDIRECT_URL_BASE:
        'https://private-user:private-password@example.com/status',
    },
    { PHONEPE_MAX_ATTEMPTS: 0 },
    { PHONEPE_MAX_ATTEMPTS: 1.5 },
    { PHONEPE_MAX_ATTEMPTS: 1001 },
    { PHONEPE_REDIRECT_URL_BASE: '/relative' },
    { PHONEPE_REDIRECT_URL_BASE: 'ftp://example.com' },
  ])('rejects invalid values %j', (overrides) => {
    expect(() =>
      validateEnvironment({ ...environment(), ...overrides }),
    ).toThrow();
  });

  it.each(['test', 'production'])(
    'rejects HTTP redirects in %s',
    (NODE_ENV) => {
      expect(() =>
        validateEnvironment({
          ...environment(),
          NODE_ENV,
          PHONEPE_REDIRECT_URL_BASE: 'http://localhost:3000/payment/status',
        }),
      ).toThrow('PHONEPE_REDIRECT_URL_BASE');
    },
  );

  it('accepts HTTP only in development and coerces numeric environment values', () => {
    expect(
      validateEnvironment({
        ...environment(),
        NODE_ENV: 'development',
        PHONEPE_REDIRECT_URL_BASE: 'http://localhost:3000/payment/status',
        PHONEPE_PAYMENT_EXPIRY_SECONDS: '300',
      }),
    ).toMatchObject({ PHONEPE_PAYMENT_EXPIRY_SECONDS: 300 });
  });
  it('requires HTTPS for the production provider even in development', () => {
    expect(() =>
      validateEnvironment({
        ...environment(),
        NODE_ENV: 'development',
        PHONEPE_ENV: 'production',
        PHONEPE_REDIRECT_URL_BASE: 'http://localhost:3000/status',
      }),
    ).toThrow('PHONEPE_REDIRECT_URL_BASE');
    expect(
      validateEnvironment({
        ...environment(),
        NODE_ENV: 'production',
        PHONEPE_ENV: 'production',
        PHONEPE_HTTP_TIMEOUT_MS: '60000',
      }),
    ).toMatchObject({
      PHONEPE_ENV: 'production',
      PHONEPE_HTTP_TIMEOUT_MS: 60000,
    });
  });
  it('never echoes offending pattern/URL values in startup errors', () => {
    try {
      validateEnvironment({
        ...environment(),
        PHONEPE_CLIENT_VERSION: 'private-client-value',
        PHONEPE_WEBHOOK_KEY_ID: 'private-key-value!',
        PHONEPE_REDIRECT_URL_BASE:
          'https://private-user:private-password@example.com/status',
      });
      throw new Error('Expected invalid configuration');
    } catch (error) {
      expect((error as Error).message).toContain('PHONEPE_CLIENT_VERSION');
      expect((error as Error).message).not.toMatch(
        /private-client-value|private-key-value|private-user|private-password/,
      );
    }
  });

  it('requires an identified HMAC key, but not SHA credentials in HMAC mode', () => {
    const input = {
      ...environment(),
      PHONEPE_WEBHOOK_AUTH_MODE: 'hmac',
      PHONEPE_WEBHOOK_USERNAME: undefined,
      PHONEPE_WEBHOOK_PASSWORD: undefined,
    };
    expect(() => validateEnvironment(input)).toThrow('PHONEPE_WEBHOOK_KEY_ID');
    expect(() =>
      validateEnvironment({ ...input, PHONEPE_WEBHOOK_KEY_ID: 'key-1' }),
    ).toThrow('PHONEPE_WEBHOOK_SECRET');
    expect(
      validateEnvironment({
        ...input,
        PHONEPE_WEBHOOK_KEY_ID: 'key-1',
        PHONEPE_WEBHOOK_SECRET: 'sandbox-only-secret',
      }),
    ).toMatchObject({ PHONEPE_WEBHOOK_AUTH_MODE: 'hmac' });
  });

  it('does not echo credential values in aggregated validation errors', () => {
    try {
      validateEnvironment({
        ...environment(),
        PHONEPE_CLIENT_SECRET: 'test-private-value',
        PHONEPE_WEBHOOK_PASSWORD: 'secret',
      });
      throw new Error('Expected validation to fail');
    } catch (error) {
      expect((error as Error).message).toContain('PHONEPE_WEBHOOK_PASSWORD');
      expect((error as Error).message).not.toContain('test-private-value');
      expect((error as Error).message).not.toContain('secret');
    }
  });

  it('maps validated values into typed config and retains existing app fields', () => {
    const original = process.env;
    try {
      const validated = validateEnvironment(environment());
      process.env = Object.fromEntries(
        Object.entries(validated).map(([key, value]) => [key, String(value)]),
      );
      expect(configuration()).toMatchObject({
        port: 8080,
        orderAccessSecret: environment().ORDER_ACCESS_SECRET,
        phonepe: {
          environment: 'sandbox',
          clientId: 'test-client',
          clientSecret: 'test-client-secret',
          clientVersion: '1',
          webhook: { authMode: 'sha', username: 'test-webhook' },
          paymentExpirySeconds: 900,
          httpTimeoutMs: 15000,
          maxAttempts: 5,
        },
      });
    } finally {
      process.env = original;
    }
  });
});
