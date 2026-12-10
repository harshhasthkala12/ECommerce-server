import configuration from './configuration';
import { validateEnvironment } from './validation';

describe('Server-only mail configuration and validation', () => {
  const originalEnv = process.env;

  const baseEnv: Record<string, string> = {
    PORT: '8080',
    NODE_ENV: 'test',
    MONGODB_URI: 'mongodb://127.0.0.1:27017/hhk-test',
    FRONTEND_URL: 'http://localhost:3000',
    ORDER_ACCESS_SECRET: 'a'.repeat(32),
    FIREBASE_PROJECT_ID: 'hhk-test',
    FIREBASE_CLIENT_EMAIL: 'firebase@example.test',
    FIREBASE_PRIVATE_KEY: 'test-private-key',
    FIREBASE_STORAGE_BUCKET: 'hhk-test.appspot.com',
    PHONEPE_ENV: 'sandbox',
    PHONEPE_CLIENT_ID: 'phonepe-client',
    PHONEPE_CLIENT_SECRET: 'phonepe-secret',
    PHONEPE_WEBHOOK_AUTH_MODE: 'sha',
    PHONEPE_WEBHOOK_USERNAME: 'webhook-user',
    PHONEPE_WEBHOOK_PASSWORD: 'strong-webhook-password-16',
    PHONEPE_REDIRECT_URL_BASE: 'https://example.test/payment/status',
  };

  afterEach(() => {
    process.env = originalEnv;
  });

  it('reads mail settings exclusively from server-side env vars and never NEXT_PUBLIC_* keys', () => {
    process.env = {
      ...originalEnv,
      ...baseEnv,
      NEXT_PUBLIC_SMTP_HOST: 'leaked-public-host',
      NEXT_PUBLIC_SMTP_PASS: 'leaked-public-pass',
      NEXT_PUBLIC_ADMIN_ACCOUNT: 'leaked-public-admin@example.test',
      NEXT_PUBLIC_EMAIL_TRIGGER_SECRET: 'leaked-public-secret',
      SMTP_HOST: 'smtp.server.test',
      SMTP_PORT: '465',
      SMTP_USER: 'orders@server.test',
      SMTP_PASS: 'server-only-pass',
      ORDER_ADMIN_EMAIL: 'admin@server.test',
      SITE_URL: 'https://harshhasthkala.com',
    };

    const config = configuration();
    expect(config.mail).toMatchObject({
      smtp: {
        host: 'smtp.server.test',
        port: 465,
        secure: true,
        user: 'orders@server.test',
        pass: 'server-only-pass',
      },
      fromAddress: 'orders@server.test',
      adminAccount: 'admin@server.test',
      siteUrl: 'https://harshhasthkala.com',
      maxAttempts: 5,
    });
  });

  it('ignores NEXT_PUBLIC_* SMTP variables when server-only vars are unset', () => {
    process.env = {
      ...originalEnv,
      ...baseEnv,
      NEXT_PUBLIC_SMTP_HOST: 'leaked-public-host',
      NEXT_PUBLIC_SMTP_PORT: '465',
      NEXT_PUBLIC_SMTP_USER: 'leaked-user@example.test',
      NEXT_PUBLIC_SMTP_PASS: 'leaked-public-pass',
      NEXT_PUBLIC_ADMIN_ACCOUNT: 'leaked-admin@example.test',
    };

    const config = configuration();
    expect(config.mail.smtp.host).toBeUndefined();
    expect(config.mail.smtp.user).toBeUndefined();
    expect(config.mail.smtp.pass).toBeUndefined();
    expect(config.mail.adminAccount).toBeUndefined();
  });

  it('rejects invalid SMTP port or admin email without echoing secrets', () => {
    expect(() =>
      validateEnvironment({
        ...baseEnv,
        SMTP_PORT: '99999',
        ORDER_ADMIN_EMAIL: 'not-an-email',
      }),
    ).toThrow(/Environment validation failed/);
  });
});
