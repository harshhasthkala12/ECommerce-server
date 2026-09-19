import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PhonePeTokenService } from './phonepe-token.service';
import { ERROR_CODES } from '../../common/constants/error-codes.constant';

// The token helper receives an endpoint selected by the client; no provider URLs here.
const endpoint = 'https://oauth.example.test/token';
const now = 1_800_000_000_000;
const response = (token = 'synthetic-token', expiresAt = now / 1000 + 600) =>
  Response.json({ access_token: token, expires_at: expiresAt });

describe('PhonePeTokenService', () => {
  let service: PhonePeTokenService;
  let fetchMock: jest.SpiedFunction<typeof fetch>;
  let logMock: jest.SpiedFunction<Logger['log']>;
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(now);
    logMock = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(response()));
    service = new PhonePeTokenService(
      new ConfigService({
        phonepe: {
          clientId: 'client +&',
          clientSecret: ' secret&=+ ',
          clientVersion: '1',
          httpTimeoutMs: 15000,
        },
      }),
    );
  });
  afterEach(() => jest.restoreAllMocks());

  it('form-encodes client credentials with exact bytes and a bounded nonredirecting request', async () => {
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    await service.getAccessToken(endpoint);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(endpoint);
    expect(init).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(timeout).toHaveBeenCalledWith(15000);
    expect(init?.body).toBeInstanceOf(URLSearchParams);
    const form = init?.body as URLSearchParams;
    expect(Object.fromEntries(form)).toEqual({
      client_id: 'client +&',
      client_secret: ' secret&=+ ',
      client_version: '1',
      grant_type: 'client_credentials',
    });
    expect(form.toString()).toContain('client_secret=+secret%26%3D%2B+');
  });

  it('returns a cached token without another request', async () => {
    await expect(service.getAccessToken(endpoint)).resolves.toBe(
      'synthetic-token',
    );
    await expect(service.getAccessToken(endpoint)).resolves.toBe(
      'synthetic-token',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refreshes at the two-minute threshold, interpreting expires_at as seconds', async () => {
    await service.getAccessToken(endpoint);
    jest.mocked(Date.now).mockReturnValue(now + 479999);
    await service.getAccessToken(endpoint);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    jest.mocked(Date.now).mockReturnValue(now + 480000);
    fetchMock.mockResolvedValueOnce(response('new-token', now / 1000 + 1200));
    await expect(service.getAccessToken(endpoint)).resolves.toBe('new-token');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('shares exactly one refresh promise among concurrent callers', async () => {
    let complete!: (value: Response) => void;
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        complete = resolve;
      }),
    );
    const first = service.getAccessToken(endpoint);
    const second = service.getAccessToken(endpoint);
    expect(first).toBe(second);
    complete(response());
    await expect(Promise.all([first, second])).resolves.toEqual([
      'synthetic-token',
      'synthetic-token',
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('invalidate clears a cached token', async () => {
    await service.getAccessToken(endpoint);
    service.invalidate();
    fetchMock.mockResolvedValueOnce(response('replacement'));
    await expect(service.getAccessToken(endpoint)).resolves.toBe('replacement');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('an invalidated flight cannot overwrite the newer cache', async () => {
    let completeOld!: (value: Response) => void;
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        completeOld = resolve;
      }),
    );
    const old = service.getAccessToken(endpoint);
    service.invalidate();
    fetchMock.mockResolvedValueOnce(response('fresh'));
    await expect(service.getAccessToken(endpoint)).resolves.toBe('fresh');
    completeOld(response('old'));
    await old;
    await expect(service.getAccessToken(endpoint)).resolves.toBe('fresh');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('completion of an invalidated flight cannot clear a newer pending flight', async () => {
    let completeOld!: (value: Response) => void;
    let completeNew!: (value: Response) => void;
    fetchMock
      .mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          completeOld = resolve;
        }),
      )
      .mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          completeNew = resolve;
        }),
      );
    const old = service.getAccessToken(endpoint);
    service.invalidate();
    const fresh = service.getAccessToken(endpoint);
    completeOld(response('old'));
    await old;
    expect(service.getAccessToken(endpoint)).toBe(fresh);
    completeNew(response('fresh'));
    await fresh;
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('a failed refresh clears the flight and allows a later retry', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('secret native details'));
    await expect(service.getAccessToken(endpoint)).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_PROVIDER_NETWORK_ERROR,
    });
    await expect(service.getAccessToken(endpoint)).resolves.toBe(
      'synthetic-token',
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    {},
    { access_token: '', expires_at: now / 1000 + 600 },
    { access_token: '  ', expires_at: now / 1000 + 600 },
    { access_token: 'secret', expires_at: now / 1000 },
    { access_token: 'secret', expires_at: '1800000600' },
    { access_token: 'secret', expires_at: Number.MAX_SAFE_INTEGER },
  ])(
    'rejects malformed/expired token responses without caching: %j',
    async (body) => {
      fetchMock.mockResolvedValueOnce(Response.json(body));
      await expect(service.getAccessToken(endpoint)).rejects.toMatchObject({
        errorCode: ERROR_CODES.PAYMENT_PROVIDER_RESPONSE_INVALID,
      });
      await expect(service.getAccessToken(endpoint)).resolves.toBe(
        'synthetic-token',
      );
    },
  );

  it.each([
    [400, ERROR_CODES.PAYMENT_PROVIDER_REQUEST_ERROR],
    [401, ERROR_CODES.PAYMENT_PROVIDER_REQUEST_ERROR],
    [503, ERROR_CODES.PAYMENT_PROVIDER_ERROR],
  ])(
    'maps auth HTTP %i without retry or provider-body leakage',
    async (status, code) => {
      fetchMock.mockResolvedValueOnce(
        new Response('secret provider internals', { status: Number(status) }),
      );
      await expect(service.getAccessToken(endpoint)).rejects.toMatchObject({
        errorCode: code,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it('maps OAuth timeout distinctly', async () => {
    fetchMock.mockRejectedValueOnce(
      new DOMException('secret timeout details', 'TimeoutError'),
    );
    await expect(service.getAccessToken(endpoint)).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_PROVIDER_TIMEOUT,
    });
  });

  it('rejects invalid OAuth JSON', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{secret'));
    await expect(service.getAccessToken(endpoint)).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_PROVIDER_RESPONSE_INVALID,
    });
  });

  it('uses a separate cache in each process/service instance', async () => {
    await service.getAccessToken(endpoint);
    const other = new PhonePeTokenService(
      new ConfigService({
        phonepe: {
          clientId: 'client',
          clientSecret: 'secret',
          clientVersion: '1',
          httpTimeoutMs: 15000,
        },
      }),
    );
    await other.getAccessToken(endpoint);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('logs only safe OAuth metadata, including on failures', async () => {
    await service.getAccessToken(endpoint);
    service.invalidate();
    fetchMock.mockRejectedValueOnce(new Error('secret&=+ provider internals'));
    await expect(service.getAccessToken(endpoint)).rejects.toMatchObject({
      message: 'Could not connect to the payment provider.',
    });
    const logged = JSON.stringify(logMock.mock.calls);
    expect(logged).toContain('oauth.token');
    for (const secret of [
      'synthetic-token',
      'secret&=+',
      'provider internals',
      'client +&',
      endpoint,
    ])
      expect(logged).not.toContain(secret);
  });
});
