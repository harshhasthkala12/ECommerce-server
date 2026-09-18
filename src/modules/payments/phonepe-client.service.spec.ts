import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PhonePeClientService } from './phonepe-client.service';
import { PhonePeTokenService } from './phonepe-token.service';
import { PhonePeEnvironment } from './enums/phonepe.enum';
import { ERROR_CODES } from '../../common/constants/error-codes.constant';
import type { PhonePeCreatePaymentRequest } from './interfaces/phonepe.interface';

const payment: PhonePeCreatePaymentRequest = {
  merchantOrderId: 'ORD-20260918-A1B2C3D4E5F6-1',
  amount: 63900,
  paymentFlow: {
    type: 'PG_CHECKOUT',
    merchantUrls: { redirectUrl: 'https://shop.example.test/status' },
  },
};
const paid = {
  orderId: 'provider-order',
  state: 'PENDING',
  expireAt: 1800000600000,
  redirectUrl: 'https://checkout.example.test/token-secret',
};
const status = { orderId: 'provider-order', state: 'COMPLETED', amount: 63900 };

describe('PhonePeClientService', () => {
  let client: PhonePeClientService;
  let tokens: PhonePeTokenService;
  let fetchMock: jest.SpiedFunction<typeof fetch>;
  let logMock: jest.SpiedFunction<Logger['log']>;
  let tokenMock: jest.SpiedFunction<PhonePeTokenService['getAccessToken']>;
  let invalidate: jest.SpiedFunction<PhonePeTokenService['invalidate']>;
  const config = (environment = PhonePeEnvironment.SANDBOX) =>
    new ConfigService({ phonepe: { environment, httpTimeoutMs: 15000 } });
  beforeEach(() => {
    logMock = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    tokens = new PhonePeTokenService(config());
    tokenMock = jest
      .spyOn(tokens, 'getAccessToken')
      .mockResolvedValue('synthetic-secret-token');
    invalidate = jest.spyOn(tokens, 'invalidate');
    client = new PhonePeClientService(config(), tokens);
    fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json(paid));
  });
  afterEach(() => jest.restoreAllMocks());

  it('attaches O-Bearer and sends unchanged paise, identifiers and JSON', async () => {
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    await expect(client.createPayment(payment)).resolves.toEqual(paid);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toMatch(/\/pg-sandbox\/checkout\/v2\/pay$/);
    expect(init).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: 'O-Bearer synthetic-secret-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payment),
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(timeout).toHaveBeenCalledWith(15000);
    expect(tokenMock.mock.calls[0]?.[0]).toMatch(
      /\/pg-sandbox\/v1\/oauth\/token$/,
    );
  });

  it('gets status with an encoded identifier and no request body', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(status));
    await expect(client.getOrderStatus('id/?#')).resolves.toEqual(status);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toContain(
      '/checkout/v2/order/id%2F%3F%23/status?details=false&errorContext=true',
    );
    expect(init?.method).toBe('GET');
    expect(init?.body).toBeUndefined();
  });

  it('supports detailed canonical status for orchestration transaction recovery', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(status));
    await client.getOrderStatus(payment.merchantOrderId, true);
    expect(fetchMock.mock.calls[0]?.[0]).toContain(
      '/status?details=true&errorContext=true',
    );
  });

  it('selects separate production identity and payment bases in the client', async () => {
    client = new PhonePeClientService(
      config(PhonePeEnvironment.PRODUCTION),
      tokens,
    );
    await client.createPayment(payment);
    expect(tokenMock.mock.calls[0]?.[0]).toMatch(
      /\/identity-manager\/v1\/oauth\/token$/,
    );
    expect(fetchMock.mock.calls[0]?.[0]).toMatch(
      /\/apis\/pg\/checkout\/v2\/pay$/,
    );
  });

  it.each(['createPayment', 'getOrderStatus'] as const)(
    'retries %s exactly once on 401 using the refreshed token',
    async (method) => {
      tokenMock
        .mockResolvedValueOnce('rejected-token')
        .mockResolvedValueOnce('refreshed-token');
      const body = method === 'createPayment' ? paid : status;
      fetchMock
        .mockResolvedValueOnce(
          new Response('private auth error', { status: 401 }),
        )
        .mockResolvedValueOnce(Response.json(body));
      if (method === 'createPayment') await client.createPayment(payment);
      else await client.getOrderStatus(payment.merchantOrderId);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(invalidate).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[1]?.[1]?.headers).toMatchObject({
        Authorization: 'O-Bearer refreshed-token',
      });
      expect(fetchMock.mock.calls[1]?.[1]?.body).toBe(
        fetchMock.mock.calls[0]?.[1]?.body,
      );
      expect(fetchMock.mock.calls[1]?.[0]).toBe(fetchMock.mock.calls[0]?.[0]);
      expect(fetchMock.mock.calls[1]?.[1]?.signal).not.toBe(
        fetchMock.mock.calls[0]?.[1]?.signal,
      );
    },
  );

  it('stops after a second 401 and invalidates the rejected refreshed token', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(new Response('private details', { status: 401 })),
    );
    await expect(client.createPayment(payment)).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_PROVIDER_REQUEST_ERROR,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(invalidate).toHaveBeenCalledTimes(2);
  });

  it.each([
    [400, ERROR_CODES.PAYMENT_PROVIDER_REQUEST_ERROR],
    [422, ERROR_CODES.PAYMENT_PROVIDER_REQUEST_ERROR],
    [500, ERROR_CODES.PAYMENT_PROVIDER_ERROR],
    [503, ERROR_CODES.PAYMENT_PROVIDER_ERROR],
  ])(
    'maps HTTP %i to a safe distinct code without retry',
    async (httpStatus, code) => {
      fetchMock.mockResolvedValueOnce(
        Response.json(
          { message: 'secret native stack', code: 'PROVIDER_PRIVATE' },
          { status: Number(httpStatus) },
        ),
      );
      await expect(client.createPayment(payment)).rejects.toMatchObject({
        errorCode: code,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(invalidate).not.toHaveBeenCalled();
    },
  );

  it('maps network failures without leaking native messages or retrying creation', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('secret network stack'));
    await expect(client.createPayment(payment)).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_PROVIDER_NETWORK_ERROR,
      message: 'Could not connect to the payment provider.',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('maps timeout distinctly and never repeats an unknown-outcome creation', async () => {
    fetchMock.mockRejectedValueOnce(
      new DOMException('secret timeout details', 'TimeoutError'),
    );
    await expect(client.createPayment(payment)).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_PROVIDER_TIMEOUT,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('honors an aborted deadline while consuming the response body', async () => {
    const controller = new AbortController();
    jest.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    const response = Response.json(status);
    jest.spyOn(response, 'json').mockImplementation(() => {
      controller.abort(new DOMException('deadline', 'TimeoutError'));
      return Promise.reject(new DOMException('body aborted', 'AbortError'));
    });
    fetchMock.mockResolvedValueOnce(response);
    await expect(
      client.getOrderStatus(payment.merchantOrderId),
    ).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_PROVIDER_TIMEOUT,
    });
  });

  it('maps body-stream transport failures separately from malformed JSON', async () => {
    const response = Response.json(status);
    jest
      .spyOn(response, 'json')
      .mockRejectedValueOnce(new TypeError('stream secret'));
    fetchMock.mockResolvedValueOnce(response);
    await expect(
      client.getOrderStatus(payment.merchantOrderId),
    ).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_PROVIDER_NETWORK_ERROR,
    });
  });

  it.each([
    null,
    {},
    { ...status, amount: '63900' },
    { ...status, amount: 1.5 },
    { ...status, state: 'UNKNOWN' },
    { ...status, paymentDetails: [{ amount: 'private' }] },
  ])(
    'rejects invalid status JSON shapes without coercion: %j',
    async (body) => {
      fetchMock.mockResolvedValueOnce(Response.json(body));
      await expect(
        client.getOrderStatus(payment.merchantOrderId),
      ).rejects.toMatchObject({
        errorCode: ERROR_CODES.PAYMENT_PROVIDER_RESPONSE_INVALID,
      });
    },
  );

  it('rejects malformed JSON without leaking the response', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response('{private provider internals'),
    );
    await expect(client.createPayment(payment)).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_PROVIDER_RESPONSE_INVALID,
    });
  });

  it('rejects an invalid payment response or insecure checkout URL', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ ...paid, redirectUrl: 'http://checkout.example.test' }),
    );
    await expect(client.createPayment(payment)).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_PROVIDER_RESPONSE_INVALID,
    });
  });

  it('tolerates unknown response fields while validating known fields', async () => {
    const body = { ...status, futureProviderField: { nested: true } };
    fetchMock.mockResolvedValueOnce(Response.json(body));
    await expect(
      client.getOrderStatus(payment.merchantOrderId),
    ).resolves.toEqual(body);
  });

  it('never sends an API request when OAuth fails', async () => {
    tokenMock.mockRejectedValueOnce(new Error('synthetic auth failure'));
    await expect(client.createPayment(payment)).rejects.toThrow(
      'synthetic auth failure',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('logs safe structured metadata on success and failure', async () => {
    await client.createPayment(payment);
    fetchMock.mockResolvedValueOnce(
      new Response('private provider stack', { status: 503 }),
    );
    await expect(client.createPayment(payment)).rejects.toMatchObject({
      errorCode: ERROR_CODES.PAYMENT_PROVIDER_ERROR,
    });
    expect(logMock).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        endpoint: 'payment.create',
        merchantOrderId: payment.merchantOrderId,
        status: 200,
        attempt: 1,
      }),
    );
    const logged = JSON.stringify(logMock.mock.calls);
    for (const secret of [
      'synthetic-secret-token',
      'token-secret',
      'private provider stack',
      'paymentFlow',
      'Authorization',
      '63900',
    ])
      expect(logged).not.toContain(secret);
  });
});
