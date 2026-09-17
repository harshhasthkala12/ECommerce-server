import { ConfigService } from '@nestjs/config';
import { createHash, createHmac } from 'node:crypto';
import { OrderAccessService } from './order-access.service';

describe('OrderAccessService compatibility', () => {
  const secret = 'unit-test-secret-not-for-production-123456789';
  const access = new OrderAccessService(
    new ConfigService({ orderAccessSecret: secret }),
  );
  const key = '86b155a8-7ce8-4fb6-81bd-f183caee6478';
  it('preserves the exact versioned HMAC algorithm and 43-character format', () => {
    const expected = createHmac('sha256', secret)
      .update(`order-access:v1:${key}`)
      .digest('base64url');
    expect(access.derive(key)).toBe(expected);
    expect(expected).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(access.derive(key)).toBe(access.derive(key));
  });
  it('hashes rather than stores raw credentials and validates retained tokens', () => {
    const token = access.derive(key);
    const hash = createHash('sha256').update(token, 'utf8').digest('hex');
    expect(access.require(token)).toEqual({ raw: token, hash });
    expect(access.matches(token, hash)).toBe(true);
    expect(access.matches(access.derive('different-key'), hash)).toBe(false);
    expect(access.matches(token, 'bad')).toBe(false);
  });
  it.each([
    undefined,
    '',
    'short',
    'a'.repeat(42),
    'a'.repeat(44),
    '+'.repeat(43),
  ])('rejects malformed credential %s', (token) => {
    expect(() => access.require(token)).toThrow(
      'A valid X-Order-Access-Token header is required',
    );
  });
  it('does not invalidate retained token reads after secret rotation', () => {
    const rotated = new OrderAccessService(
      new ConfigService({
        orderAccessSecret: 'different-secret-not-for-production-123456789',
      }),
    );
    const token = access.derive(key);
    expect(rotated.require(token).hash).toBe(access.require(token).hash);
    expect(rotated.derive(key)).not.toBe(token);
  });
});
