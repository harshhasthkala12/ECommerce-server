import { ConfigService } from '@nestjs/config';
import { createHash, createHmac } from 'node:crypto';
import { PhonePeSignatureService } from './phonepe-signature.service';
import type { PhonePeWebhookKeyLookup } from './interfaces/phonepe-webhook-key.interface';

const raw = Buffer.from(
  '{ "event": "checkout.order.completed", "note": "₹" }\n',
);
const username = 'test-webhook';
const password = ' exact-test-password ';
const sha = createHash('sha256')
  .update(`${username}:${password}`)
  .digest('hex');

describe('PhonePeSignatureService', () => {
  const lookup = jest.fn<string | undefined, [string]>();
  const keys: PhonePeWebhookKeyLookup = { getSecret: lookup };
  const service = (mode = 'sha') =>
    new PhonePeSignatureService(
      new ConfigService({
        phonepe: { webhook: { authMode: mode, username, password } },
      }),
      keys,
    );
  beforeEach(() => {
    lookup.mockReset();
    lookup.mockReturnValue('test-hmac-secret');
  });

  it('accepts valid SHA and preserves credential whitespace', () => {
    expect(service().verify({ authorization: sha }, raw)).toBe(true);
    expect(lookup).not.toHaveBeenCalled();
  });

  it.each([`SHA256 ${sha}`, `sha256 ${sha.toUpperCase()}`, sha.toUpperCase()])(
    'accepts optional prefix and case-insensitive SHA: %s',
    (authorization) => {
      expect(service().verify({ Authorization: authorization }, raw)).toBe(
        true,
      );
    },
  );

  it('rejects SHA generated with the wrong password', () => {
    const wrong = createHash('sha256')
      .update(`${username}:wrong`)
      .digest('hex');
    expect(service().verify({ authorization: wrong }, raw)).toBe(false);
  });

  it('explicitly documents that SHA does not bind body bytes', () => {
    expect(
      service().verify({ authorization: sha }, Buffer.from('modified')),
    ).toBe(true);
  });

  it.each([
    '',
    'a'.repeat(63),
    'a'.repeat(65),
    'g'.repeat(64),
    `${sha},${sha}`,
    `Bearer ${sha}`,
  ])(
    'rejects invalid hex/length/prefix without throwing: %s',
    (authorization) => {
      expect(service().verify({ authorization }, raw)).toBe(false);
    },
  );

  it('accepts valid raw-byte HMAC and resolves the supplied key ID', () => {
    const signature = createHmac('sha256', 'test-hmac-secret')
      .update(raw)
      .digest('hex');
    expect(
      service('hmac').verify(
        {
          'X-PhonePe-Checksum-Key-Id': 'key-1',
          'X-PhonePe-Checksum-Signature': signature.toUpperCase(),
        },
        raw,
      ),
    ).toBe(true);
    expect(lookup).toHaveBeenCalledWith('key-1');
  });

  it('matches an independent HMAC-SHA256 known-answer vector (RFC 4231 case 1)', () => {
    lookup.mockReturnValue('\x0b'.repeat(20));
    expect(
      service('hmac').verify(
        {
          'x-phonepe-checksum-key-id': 'vector-key',
          'x-phonepe-checksum-signature':
            'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7',
        },
        Buffer.from('Hi There'),
      ),
    ).toBe(true);
  });

  it('rejects a single modified byte and reserialized JSON', () => {
    const signature = createHmac('sha256', 'test-hmac-secret')
      .update(raw)
      .digest('hex');
    const headers = {
      'x-phonepe-checksum-key-id': 'key-1',
      'x-phonepe-checksum-signature': signature,
    };
    const modified = Buffer.from(raw);
    modified[1] = 10;
    expect(service('hmac').verify(headers, modified)).toBe(false);
    expect(
      service('hmac').verify(
        headers,
        Buffer.from(JSON.stringify(JSON.parse(raw.toString()) as unknown)),
      ),
    ).toBe(false);
  });

  it('rejects unknown key IDs', () => {
    lookup.mockReturnValue(undefined);
    expect(
      service('hmac').verify(
        {
          'x-phonepe-checksum-key-id': 'unknown',
          'x-phonepe-checksum-signature': 'a'.repeat(64),
        },
        raw,
      ),
    ).toBe(false);
  });
  it.each(['invalid key', 'x'.repeat(129)])(
    'rejects malformed/bounded key ID without resolving it: %s',
    (keyId) => {
      expect(
        service('hmac').verify(
          {
            'x-phonepe-checksum-key-id': keyId,
            'x-phonepe-checksum-signature': 'a'.repeat(64),
          },
          raw,
        ),
      ).toBe(false);
      expect(lookup).not.toHaveBeenCalled();
    },
  );
  it('fails closed when the lookup throws without exposing its diagnostics', () => {
    lookup.mockImplementation(() => {
      throw new Error('private-key-secret');
    });
    expect(
      service('hmac').verify(
        {
          'x-phonepe-checksum-key-id': 'key-1',
          'x-phonepe-checksum-signature': 'a'.repeat(64),
        },
        raw,
      ),
    ).toBe(false);
  });

  it('supports overlapping rotation through the lookup interface', () => {
    lookup.mockImplementation(
      (id) =>
        ({ old: 'old-secret', current: 'new-secret' })[id as 'old' | 'current'],
    );
    for (const [id, secret] of [
      ['old', 'old-secret'],
      ['current', 'new-secret'],
    ]) {
      expect(
        service('hmac').verify(
          {
            'x-phonepe-checksum-key-id': id,
            'x-phonepe-checksum-signature': createHmac('sha256', secret!)
              .update(raw)
              .digest('hex'),
          },
          raw,
        ),
      ).toBe(true);
    }
  });

  it.each([
    {},
    { 'x-phonepe-checksum-key-id': 'key-1' },
    { 'x-phonepe-checksum-signature': 'a'.repeat(64) },
    {
      'x-phonepe-checksum-key-id': ['key-1'],
      'x-phonepe-checksum-signature': 'a'.repeat(64),
    },
    {
      'x-phonepe-checksum-key-id': 'key-1',
      'x-phonepe-checksum-signature': 'not-hex',
    },
  ])('rejects missing/ambiguous/malformed HMAC headers: %j', (headers) => {
    expect(service('hmac').verify(headers, raw)).toBe(false);
  });

  it.each([
    {},
    { authorization: [sha] },
    { authorization: sha, Authorization: sha },
  ])('rejects missing/ambiguous SHA headers: %j', (headers) => {
    expect(service().verify(headers, raw)).toBe(false);
  });

  it.each(['sha', 'hmac'])('rejects missing/empty body for %s', (mode) => {
    expect(service(mode).verify({ authorization: sha }, undefined)).toBe(false);
    expect(service(mode).verify({ authorization: sha }, Buffer.alloc(0))).toBe(
      false,
    );
  });

  it('fails closed for unknown configured modes or missing SHA credentials', () => {
    expect(service('unsupported').verify({ authorization: sha }, raw)).toBe(
      false,
    );
    const missing = new PhonePeSignatureService(
      new ConfigService({ phonepe: { webhook: { authMode: 'sha' } } }),
      keys,
    );
    expect(missing.verify({ authorization: sha }, raw)).toBe(false);
  });
});
