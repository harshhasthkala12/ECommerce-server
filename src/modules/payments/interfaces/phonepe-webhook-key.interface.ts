/** Replace this provider with a multi-key lookup to support overlapping rotation. */
export interface PhonePeWebhookKeyLookup {
  getSecret(keyId: string): string | undefined;
}

export const PHONEPE_WEBHOOK_KEY_LOOKUP = Symbol('PHONEPE_WEBHOOK_KEY_LOOKUP');
