import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { PHONEPE_HEADERS } from './constants/phonepe.constants';
import { PhonePeWebhookAuthMode } from './enums/phonepe.enum';
import type { PhonePeConfig } from './interfaces/phonepe.interface';
import { PHONEPE_WEBHOOK_KEY_LOOKUP } from './interfaces/phonepe-webhook-key.interface';
import type { PhonePeWebhookKeyLookup } from './interfaces/phonepe-webhook-key.interface';

export type PhonePeWebhookHeaders = Readonly<
  Record<string, string | string[] | undefined>
>;

@Injectable()
export class PhonePeSignatureService {
  private readonly config: PhonePeConfig;
  constructor(
    config: ConfigService,
    @Inject(PHONEPE_WEBHOOK_KEY_LOOKUP)
    private readonly keys: PhonePeWebhookKeyLookup,
  ) {
    this.config = config.getOrThrow<PhonePeConfig>('phonepe');
  }

  /** Authentication only: does not authorize an Order or validate event semantics. */
  verify(headers: PhonePeWebhookHeaders, rawBody: Buffer | undefined): boolean {
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) return false;
    if (this.config.webhook.authMode === PhonePeWebhookAuthMode.SHA) {
      const { username, password } = this.config.webhook;
      if (!username || !password) return false;
      const authorization = this.header(headers, PHONEPE_HEADERS.authorization);
      if (!authorization) return false;
      const supplied = authorization.replace(/^SHA256 /i, '');
      const expected = createHash('sha256')
        .update(`${username}:${password}`)
        .digest();
      // SHA authenticates credentials, not payload integrity. Prefer SHA until a
      // real sandbox sample confirms the provisional HMAC wire format below.
      return this.matches(supplied, expected);
    }
    if (this.config.webhook.authMode !== PhonePeWebhookAuthMode.HMAC)
      return false;
    const keyId = this.header(headers, PHONEPE_HEADERS.checksumKeyId);
    const signature = this.header(headers, PHONEPE_HEADERS.checksumSignature);
    if (
      !keyId ||
      keyId.length > 128 ||
      !/^[A-Za-z0-9_-]+$/.test(keyId) ||
      !signature
    )
      return false;
    let secret: string | undefined;
    try {
      secret = this.keys.getSecret(keyId);
    } catch {
      return false;
    } // A failing key resolver must fail closed without diagnostics.
    if (!secret) return false;
    // Provisional: HMAC-SHA256 over exact raw bytes, UTF-8 secret, hex digest.
    // Do not claim provider compatibility until verified against sandbox delivery.
    return this.matches(
      signature,
      createHmac('sha256', secret).update(rawBody).digest(),
    );
  }

  private header(
    headers: PhonePeWebhookHeaders,
    name: string,
  ): string | undefined {
    const matches = Object.entries(headers).filter(
      ([key]) => key.toLowerCase() === name,
    );
    if (matches.length !== 1) return undefined;
    const value = matches[0]?.[1];
    return typeof value === 'string' ? value : undefined;
  }

  private matches(hex: string, expected: Buffer): boolean {
    // Reject malformed hex before decoding (Buffer.from otherwise truncates it).
    if (!/^[a-f0-9]{64}$/i.test(hex)) return false;
    const supplied = Buffer.from(hex, 'hex');
    return (
      supplied.length === expected.length && timingSafeEqual(supplied, expected)
    );
  }
}
