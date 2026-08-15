import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { ORDER_ACCESS_TOKEN_PATTERN } from '../constants/order.constants';

@Injectable()
export class OrderAccessService {
  private readonly secret: string;
  constructor(config: ConfigService) {
    this.secret = config.getOrThrow<string>('orderAccessSecret');
  }
  derive(idempotencyKey: string): string {
    return createHmac('sha256', this.secret)
      .update(`order-access:v1:${idempotencyKey}`)
      .digest('base64url');
  }
  hash(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
  }
  require(raw?: string): { raw: string; hash: string } {
    if (!raw || !ORDER_ACCESS_TOKEN_PATTERN.test(raw))
      throw new UnauthorizedException(
        'A valid X-Order-Access-Token header is required',
      );
    return { raw, hash: this.hash(raw) };
  }
  matches(raw: string, expectedHash: string): boolean {
    const actual = Buffer.from(this.hash(raw), 'hex');
    const expected = Buffer.from(expectedHash, 'hex');
    return (
      actual.length === expected.length && timingSafeEqual(actual, expected)
    );
  }
}
