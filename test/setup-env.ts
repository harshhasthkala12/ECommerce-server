process.env.FIREBASE_PROJECT_ID ??= 'test-project';
process.env.FIREBASE_CLIENT_EMAIL ??= 'firebase@example.com';
process.env.FIREBASE_PRIVATE_KEY ??= 'test-private-key';
process.env.FIREBASE_STORAGE_BUCKET ??= 'test-bucket';

// Synthetic PhonePe configuration only; Phase 1 makes no provider calls.
process.env.PHONEPE_ENV ??= 'sandbox';
process.env.PHONEPE_CLIENT_ID ??= 'test-phonepe-client';
process.env.PHONEPE_CLIENT_SECRET ??= 'test-phonepe-secret';
process.env.PHONEPE_WEBHOOK_AUTH_MODE ??= 'sha';
process.env.PHONEPE_WEBHOOK_USERNAME ??= 'test-phonepe-webhook';
process.env.PHONEPE_WEBHOOK_PASSWORD ??= 'test-phonepe-webhook-password';
process.env.PHONEPE_REDIRECT_URL_BASE ??= 'https://example.com/payment/status';
