import {
  Controller,
  ExecutionContext,
  Get,
  HttpStatus,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { createHmac } from 'node:crypto';
import request from 'supertest';
import { Public } from '../../../common/decorators/public.decorator';
import { ApplicationException } from '../../../common/exceptions/application.exception';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { ResponseInterceptor } from '../../../common/interceptors/response.interceptor';
import { RequestLoggingInterceptor } from '../../../common/interceptors/request-logging.interceptor';
import { GlobalValidationPipe } from '../../../common/pipes/global-validation.pipe';
import { PAYMENT_JSON_BODY_LIMIT_BYTES } from '../constants/payment.constants';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import { FirebaseAuthGuard } from '../../auth/guards/firebase-auth.guard';
import { OrderAccessService } from '../../orders/services/order-access.service';
import { OrderService } from '../../orders/services/order.service';
import { PhonePeWebhookAuthMode } from '../enums/phonepe.enum';
import { PaymentAttemptState } from '../enums/payment-attempt-state.enum';
import { PaymentStatus } from '../../orders/enums/order-status.enum';
import { configurePaymentBodyParser } from '../http/payment-body-parser';
import { PaymentService } from '../payment.service';
import { PhonePeSignatureService } from '../phonepe-signature.service';
import { PaymentRepository } from '../repositories/payment.repository';
import { WebhookEventRepository } from '../repositories/webhook-event.repository';
import { ConfigService } from '@nestjs/config';
import { PaymentController } from './payment.controller';
import { PhonePeWebhookController } from './phonepe-webhook.controller';
import { AdminPaymentController } from './admin-payment.controller';
import {
  TEST_GUEST_TOKEN,
  TEST_ORDER_NUMBER,
  TEST_MERCHANT_ID,
  TEST_RAW_EVENT,
  TEST_SHA,
  paymentResult,
  webhookFixture,
} from './payment-http.fixture';

@Controller('auth-probe')
class AuthProbeController {
  @Get('private') privateRoute() {
    return true;
  }
  @Public() @Get('public') publicRoute() {
    return true;
  }
}

describe('Payment HTTP surface and security', () => {
  let app: NestExpressApplication;
  let fixture: ReturnType<typeof webhookFixture>;
  let guard: FirebaseAuthGuard;
  let customerPayments: { initiate: jest.Mock; status: jest.Mock };
  let tokens: { verify: jest.Mock };
  let log: jest.SpyInstance;
  let warn: jest.SpyInstance;
  let currentResult = paymentResult();
  let orderError: ApplicationException | undefined;
  let findAuthorized: jest.Mock;

  beforeEach(async () => {
    fixture = webhookFixture();
    currentResult = paymentResult();
    orderError = undefined;
    log = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const access = new OrderAccessService(fixture.config);
    findAuthorized = jest.fn((_number: string, hash: string) =>
      Promise.resolve(
        hash === access.hash(TEST_GUEST_TOKEN)
          ? { orderNumber: TEST_ORDER_NUMBER }
          : null,
      ),
    );
    // Real exported Order boundary and OrderAccessService preserve guest authorization.
    const orders = new OrderService(
      { findAuthorized } as never,
      access,
      {} as never,
      {} as never,
      {} as never,
    );
    customerPayments = {
      initiate: jest.fn(async (number: string, token?: string) => {
        await orders.getAuthorizedForPayment(number, token);
        if (orderError) throw orderError;
        return currentResult;
      }),
      status: jest.fn(async (number: string, token?: string) => {
        await orders.getAuthorizedForPayment(number, token);
        return currentResult;
      }),
    };
    const module = await Test.createTestingModule({
      controllers: [
        PaymentController,
        PhonePeWebhookController,
        AdminPaymentController,
        AuthProbeController,
      ],
      providers: [
        {
          provide: PaymentService,
          useValue: {
            ...customerPayments,
            reconcile: fixture.payments.reconcile,
          },
        },
        { provide: PhonePeSignatureService, useValue: fixture.signatures },
        { provide: WebhookEventRepository, useValue: fixture.events },
        { provide: PaymentRepository, useValue: fixture.attempts },
        { provide: ConfigService, useValue: fixture.config },
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>({
      rawBody: true,
    });
    tokens = {
      verify: jest.fn().mockResolvedValue({ firebaseUid: 'test-uid' }),
    };
    guard = new FirebaseAuthGuard(
      new Reflector(),
      tokens as never,
      {
        findOrCreate: jest
          .fn()
          .mockResolvedValue({ customerId: 'test-customer' }),
      } as never,
    );
    app.useGlobalGuards(guard);
    configurePaymentBodyParser(app);
    app.useGlobalPipes(new GlobalValidationPipe());
    app.useGlobalInterceptors(
      new RequestLoggingInterceptor(),
      new ResponseInterceptor(),
    );
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  });
  afterEach(async () => {
    await app.close();
    log.mockRestore();
    warn.mockRestore();
  });

  const initiate = () =>
    request(app.getHttpServer())
      .post('/payments/phonepe/initiate')
      .set('X-Order-Access-Token', TEST_GUEST_TOKEN)
      .send({ orderNumber: TEST_ORDER_NUMBER });
  const status = () =>
    request(app.getHttpServer())
      .get(`/payments/phonepe/status/${TEST_ORDER_NUMBER}`)
      .set('X-Order-Access-Token', TEST_GUEST_TOKEN);
  const webhook = (body = TEST_RAW_EVENT, signature = TEST_SHA) =>
    request(app.getHttpServer())
      .post('/payments/phonepe/webhook')
      .set('Content-Type', 'application/json')
      .set('Authorization', signature)
      .send(body);

  it('initiates with the guest token and returns one data envelope', async () => {
    const result = await initiate().expect(200);
    expect(customerPayments.initiate).toHaveBeenCalledWith(
      TEST_ORDER_NUMBER,
      TEST_GUEST_TOKEN,
    );
    expect(findAuthorized).toHaveBeenCalledWith(
      TEST_ORDER_NUMBER,
      expect.any(String),
    );
    expect(result.body as unknown).toEqual({
      success: true,
      timestamp: expect.any(String) as unknown,
      data: {
        merchantOrderId: TEST_MERCHANT_ID,
        tokenUrl: currentResult.tokenUrl,
        amount: 119800,
        currency: 'INR',
        expireAt: currentResult.expireAt!.toISOString(),
        state: 'PENDING',
        paymentStatus: PaymentStatus.PENDING,
      },
    });
  });
  it('returns the same pending attempt for repeated initiation', async () => {
    const first = await initiate().expect(200);
    const second = await initiate().expect(200);
    expect((first.body as { data: unknown }).data).toEqual(
      (second.body as { data: unknown }).data,
    );
  });
  it('rejects client amount and unknown fields before orchestration', async () => {
    await request(app.getHttpServer())
      .post('/payments/phonepe/initiate')
      .set('X-Order-Access-Token', TEST_GUEST_TOKEN)
      .send({ orderNumber: TEST_ORDER_NUMBER, amount: 1 })
      .expect(400);
    expect(customerPayments.initiate).not.toHaveBeenCalled();
  });
  it('validates existing checkout identifiers in body and path', async () => {
    await request(app.getHttpServer())
      .post('/payments/phonepe/initiate')
      .send({ orderNumber: 'changed-id' })
      .expect(400);
    await request(app.getHttpServer())
      .get('/payments/phonepe/status/changed-id')
      .expect(400);
    expect(customerPayments.status).not.toHaveBeenCalled();
  });
  it.each(['initiate', 'status'])(
    '%s rejects missing and malformed guest tokens',
    async (route) => {
      const query = () =>
        route === 'initiate'
          ? request(app.getHttpServer())
              .post('/payments/phonepe/initiate')
              .send({ orderNumber: TEST_ORDER_NUMBER })
          : request(app.getHttpServer()).get(
              `/payments/phonepe/status/${TEST_ORDER_NUMBER}`,
            );
      await query().expect(401);
      await query().set('X-Order-Access-Token', 'invalid').expect(401);
      expect(findAuthorized).not.toHaveBeenCalled();
    },
  );
  it('valid Firebase authentication still requires a guest token', async () => {
    await request(app.getHttpServer())
      .post('/payments/phonepe/initiate')
      .set('Authorization', 'Bearer synthetic-firebase')
      .send({ orderNumber: TEST_ORDER_NUMBER })
      .expect(401);
    expect(tokens.verify).toHaveBeenCalledWith('synthetic-firebase');
    expect(findAuthorized).not.toHaveBeenCalled();
  });
  it('hides absent/out-of-scope Orders with the existing authorized lookup', async () => {
    findAuthorized.mockResolvedValue(null);
    await initiate().expect(404);
    await status().expect(404);
  });
  it('forwards a non-payable Order error without a response leak', async () => {
    orderError = new ApplicationException(
      'Order is not payable',
      ERROR_CODES.ORDER_NOT_PAYABLE,
      HttpStatus.CONFLICT,
    );
    const result = await initiate().expect(409);
    expect(result.body as unknown).toMatchObject({
      success: false,
      errorCode: ERROR_CODES.ORDER_NOT_PAYABLE,
    });
  });
  it.each([
    PaymentAttemptState.PENDING,
    PaymentAttemptState.COMPLETED,
    PaymentAttemptState.FAILED,
    PaymentAttemptState.EXPIRED,
  ])(
    'returns authoritative %s status without checkout/internal fields',
    async (state) => {
      currentResult = Object.assign(paymentResult(state), {
        _id: 'internal',
        transactionId: 'private-tx',
        accessTokenHash: 'private-hash',
        lastProviderSnapshot: { secret: 'provider-secret' },
        access_token: 'oauth-secret',
      });
      const result = await status().expect(200);
      expect(customerPayments.status).toHaveBeenCalledWith(
        TEST_ORDER_NUMBER,
        TEST_GUEST_TOKEN,
      );
      expect((result.body as { data: unknown }).data).toEqual({
        merchantOrderId: TEST_MERCHANT_ID,
        amount: 119800,
        currency: 'INR',
        expireAt: currentResult.expireAt!.toISOString(),
        state,
        paymentStatus: currentResult.paymentStatus,
      });
      expect(JSON.stringify(result.body)).not.toMatch(
        /internal|private-tx|private-hash|provider-secret|oauth-secret|tokenUrl|pollInterval|attempt/,
      );
    },
  );
  it('initiation also hides provider snapshots, transactions and guest hashes', async () => {
    Object.assign(currentResult, {
      transactionId: 'hidden',
      _id: 'hidden',
      lastProviderSnapshot: 'hidden',
      accessTokenHash: 'hidden',
    });
    const result = await initiate().expect(200);
    expect(JSON.stringify(result.body)).not.toMatch(
      /hidden|transactionId|accessTokenHash|lastProviderSnapshot|_id/,
    );
  });
  it('returns partially_paid from the payment status endpoint without changing attempt state', async () => {
    currentResult = {
      ...paymentResult(PaymentAttemptState.COMPLETED),
      paymentStatus: PaymentStatus.PARTIALLY_PAID,
      amount: 35940,
    };
    const result = await status().expect(200);
    expect(result.body).toMatchObject({
      data: {
        state: PaymentAttemptState.COMPLETED,
        paymentStatus: PaymentStatus.PARTIALLY_PAID,
        amount: 35940,
      },
    });
  });
  it('production request and callback logs omit credential headers and checkout URLs', async () => {
    await initiate().expect(200);
    await webhook().expect(200);
    const logged = JSON.stringify({
      logs: log.mock.calls as unknown,
      warnings: warn.mock.calls as unknown,
    });
    for (const secret of [
      TEST_GUEST_TOKEN,
      TEST_SHA,
      'test-password',
      'test-hmac-secret',
      currentResult.tokenUrl!,
    ])
      expect(logged).not.toContain(secret);
  });
  it('payment HTTP logs exclude query tokens and invalid client path values', async () => {
    await request(app.getHttpServer())
      .get(
        `/payments/phonepe/status/${TEST_ORDER_NUMBER}?guestToken=${TEST_GUEST_TOKEN}`,
      )
      .set('X-Order-Access-Token', TEST_GUEST_TOKEN)
      .expect(200);
    await request(app.getHttpServer())
      .get(`/payments/phonepe/status/${TEST_GUEST_TOKEN}`)
      .expect(400);
    expect(JSON.stringify(log.mock.calls)).not.toContain(TEST_GUEST_TOKEN);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'payment.http',
        path: '/payments/phonepe/status/:orderNumber',
      }),
    );
  });
  it('logs payment errors with their actual status before exception-filter response handling', async () => {
    await webhook(TEST_RAW_EVENT, '0'.repeat(64)).expect(401);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'payment.http',
        path: '/payments/phonepe/webhook',
        statusCode: 401,
      }),
    );
    customerPayments.initiate.mockRejectedValueOnce(
      new ApplicationException(
        'Provider unavailable',
        ERROR_CODES.PAYMENT_PROVIDER_ERROR,
        HttpStatus.BAD_GATEWAY,
      ),
    );
    await initiate().expect(502);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'payment.http',
        path: '/payments/phonepe/initiate',
        statusCode: 502,
      }),
    );
  });
  it('redacts native parser-error logs before the controller runs, preserving the size-limit response', async () => {
    const errorLog = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    try {
      await request(app.getHttpServer())
        .post(`/payments/phonepe/webhook?guestToken=${TEST_GUEST_TOKEN}`)
        .set('Authorization', TEST_SHA)
        .send({ payload: 'x'.repeat(PAYMENT_JSON_BODY_LIMIT_BYTES) })
        .expect(500);
      expect(fixture.rows.size).toBe(0);
      expect(errorLog).toHaveBeenCalledWith({
        operation: 'payment.http.unhandled',
        method: 'POST',
        path: '/payments/phonepe',
        statusCode: 500,
        errorCode: ERROR_CODES.INTERNAL_SERVER_ERROR,
      });
      expect(JSON.stringify(errorLog.mock.calls)).not.toMatch(
        new RegExp(`${TEST_GUEST_TOKEN}|${TEST_SHA}|stack|guestToken`),
      );
    } finally {
      errorLog.mockRestore();
    }
  });
  it('sanitizes unexpected persistence failures before global exception logging', async () => {
    const errorLog = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    try {
      customerPayments.initiate.mockRejectedValueOnce(
        new Error(
          'mongodb://private-user:private-password@private-server guest-secret',
        ),
      );
      const result = await initiate().expect(500);
      expect(result.body as unknown).toMatchObject({
        success: false,
        message: 'Payment request failed',
      });
      expect(JSON.stringify(result.body)).not.toMatch(
        /private-|guest-secret|mongodb/,
      );
      expect(errorLog).not.toHaveBeenCalled();
    } finally {
      errorLog.mockRestore();
    }
  });
  it('does not return a checkout contract for incomplete/terminal service results', async () => {
    currentResult = paymentResult(PaymentAttemptState.COMPLETED);
    await initiate().expect(503);
    currentResult = paymentResult();
    delete currentResult.tokenUrl;
    await initiate().expect(503);
  });

  it('accepts valid SHA and persists before canonical reconciliation', async () => {
    const result = await webhook().expect(200);
    expect(result.body as unknown).toMatchObject({
      success: true,
      data: { received: true },
    });
    const eventOrder = fixture.events.create.mock.invocationCallOrder[0];
    const reconcileOrder =
      fixture.payments.reconcile.mock.invocationCallOrder[0];
    expect(eventOrder).toBeDefined();
    expect(reconcileOrder).toBeDefined();
    expect(eventOrder!).toBeLessThan(reconcileOrder!);
    expect(fixture.payments.reconcile).toHaveBeenCalledWith(
      TEST_MERCHANT_ID,
      'webhook',
    );
    expect([...fixture.rows.values()][0]?.processed).toBe(true);
    expect(tokens.verify).not.toHaveBeenCalled();
  });
  it('accepts optional SHA prefix/case', async () => {
    await webhook(TEST_RAW_EVENT, `SHA256 ${TEST_SHA.toUpperCase()}`).expect(
      200,
    );
  });
  it('invalid SHA changes nothing', async () => {
    await webhook(TEST_RAW_EVENT, '0'.repeat(64)).expect(401);
    expect(fixture.events.create).not.toHaveBeenCalled();
    expect(fixture.payments.reconcile).not.toHaveBeenCalled();
    expect(fixture.attempts.findByMerchantOrderId).not.toHaveBeenCalled();
  });
  it('acknowledges duplicate delivery without repeating reconciliation', async () => {
    await webhook().expect(200);
    await webhook().expect(200);
    expect(fixture.rows.size).toBe(1);
    expect(fixture.payments.reconcile).toHaveBeenCalledTimes(1);
  });
  it('ignores unknown merchantOrderId safely after authenticated storage', async () => {
    await webhook(
      JSON.stringify({
        event: 'checkout.order.completed',
        payload: { merchantOrderId: 'unknown-order' },
      }),
    ).expect(200);
    expect(fixture.payments.reconcile).not.toHaveBeenCalled();
    expect([...fixture.rows.values()][0]?.processed).toBe(true);
    expect(JSON.stringify(log.mock.calls)).not.toContain('unknown-order');
  });
  it('persists provider extensions and ignores unsupported event types', async () => {
    await webhook(
      JSON.stringify({
        event: 'future.event',
        payload: { extra: true },
        another: 'field',
      }),
    ).expect(200);
    expect(fixture.payments.reconcile).not.toHaveBeenCalled();
    expect([...fixture.rows.values()][0]?.processed).toBe(true);
  });
  it.each([
    { event: 'checkout.order.completed' },
    { event: 'checkout.order.completed', payload: {} },
    {
      event: 'checkout.order.failed',
      payload: { merchantOrderId: ['invalid'] },
    },
  ])(
    'rejects missing required fields without writing a receipt',
    async (body) => {
      await webhook(JSON.stringify(body)).expect(400);
      expect(fixture.events.create).not.toHaveBeenCalled();
    },
  );
  it('stores a safe processing failure and recovers duplicate delivery', async () => {
    fixture.payments.reconcile.mockRejectedValueOnce(
      new Error('oauth-secret guest-secret credential-secret'),
    );
    await webhook().expect(200);
    expect([...fixture.rows.values()][0]).toMatchObject({
      processed: false,
      processingError: ERROR_CODES.PAYMENT_WEBHOOK_PROCESSING_FAILED,
    });
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(
      /oauth-secret|guest-secret|credential-secret|test-password|test-user/,
    );
    await webhook().expect(200);
    expect([...fixture.rows.values()][0]?.processed).toBe(true);
  });
  it('returns retryable 503 for storage failure without exposing diagnostics', async () => {
    fixture.events.create.mockRejectedValueOnce(
      new Error('mongodb://user:secret@private'),
    );
    const result = await webhook().expect(503);
    expect(JSON.stringify(result.body)).not.toMatch(/mongodb|secret|private/);
    expect(fixture.payments.reconcile).not.toHaveBeenCalled();
  });
  it('verifies exact raw bytes using optional HMAC and rejects a changed body', async () => {
    fixture.phonepe.webhook.authMode = PhonePeWebhookAuthMode.HMAC;
    const raw = `{ "event": "checkout.order.completed", "payload": { "merchantOrderId": "${TEST_MERCHANT_ID}", "text": "₹" } }\n`;
    const signature = createHmac('sha256', 'test-hmac-secret')
      .update(Buffer.from(raw))
      .digest('hex');
    const spy = jest.spyOn(fixture.signatures, 'verify');
    const query = (body: string) =>
      request(app.getHttpServer())
        .post('/payments/phonepe/webhook')
        .set('Content-Type', 'application/json')
        .set('x-phonepe-checksum-key-id', 'test-key')
        .set('x-phonepe-checksum-signature', signature)
        .send(body);
    await query(raw).expect(200);
    expect(spy.mock.calls[0]?.[1]).toEqual(Buffer.from(raw));
    await query(`${raw} `).expect(401);
    expect(fixture.rows.size).toBe(1);
  });
  it('does not permit unsigned callbacks', async () => {
    await request(app.getHttpServer())
      .post('/payments/phonepe/webhook')
      .send(JSON.parse(TEST_RAW_EVENT) as Record<string, unknown>)
      .expect(401);
    expect(fixture.rows.size).toBe(0);
  });
  it('Firebase exemption is limited to the exact webhook handler', async () => {
    await request(app.getHttpServer())
      .get('/auth-probe/private')
      .set('Authorization', TEST_SHA)
      .expect(401);
    await request(app.getHttpServer())
      .get('/auth-probe/public')
      .set('Authorization', TEST_SHA)
      .expect(401);
    await request(app.getHttpServer()).get('/auth-probe/public').expect(200);
    await initiate().set('Authorization', TEST_SHA).expect(401);
    const context = {
      getClass: () => PhonePeWebhookController,
      getHandler: () =>
        // eslint-disable-next-line @typescript-eslint/unbound-method -- Metadata identity is inspected, never invoked.
        PhonePeWebhookController.prototype.recoverUnprocessedEvents,
      switchToHttp: () => ({
        getRequest: () => ({ headers: { authorization: TEST_SHA } }),
      }),
    } as unknown as ExecutionContext;
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
  it('exposes no admin refund/OAuth/recovery methods', async () => {
    await request(app.getHttpServer())
      .post('/admin/payments/refund')
      .expect(404);
    await request(app.getHttpServer())
      .get('/payments/phonepe/oauth')
      .expect(404);
    await request(app.getHttpServer())
      .post('/payments/phonepe/recoverUnprocessedEvents')
      .expect(404);
  });
  it('Swagger documents data-only contracts, headers, failures and flexible callbacks', () => {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .addTag(
          'Internal dashboard endpoints',
          'Refunds are handled manually in PhonePe Merchant Dashboard; no server routes.',
        )
        .build(),
    );
    const initiateOperation = doc.paths['/payments/phonepe/initiate']?.post;
    expect(initiateOperation).toBeDefined();
    expect(initiateOperation?.responses).toHaveProperty('200');
    expect(initiateOperation?.responses).toHaveProperty('401');
    expect(initiateOperation?.responses).toHaveProperty('504');
    expect(initiateOperation?.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'X-Order-Access-Token',
          in: 'header',
          required: true,
        }),
      ]),
    );
    const schemas = doc.components?.schemas;
    expect(schemas).toBeDefined();
    expect(
      doc.paths['/payments/phonepe/status/{orderNumber}']?.get?.parameters,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'orderNumber',
          in: 'path',
          required: true,
        }),
      ]),
    );
    expect(schemas?.PaymentStatusResponseDto).toHaveProperty(
      'properties.state',
    );
    expect(schemas?.PaymentStatusResponseDto).toHaveProperty(
      'properties.paymentStatus.enum',
      ['pending', 'partially_paid', 'paid', 'failed', 'refunded'],
    );
    expect(schemas?.PaymentStatusResponseDto).not.toHaveProperty(
      'properties.data',
    );
    expect(schemas?.InitiatePaymentResponseDto).toHaveProperty(
      'required',
      expect.arrayContaining(['tokenUrl', 'expireAt']),
    );
    expect(
      JSON.stringify(doc.paths['/payments/phonepe/webhook']?.post?.requestBody),
    ).toContain('additionalProperties');
    expect(doc.tags).toContainEqual(
      expect.objectContaining({
        name: 'Internal dashboard endpoints',
        description: expect.stringContaining('manually') as unknown,
      }),
    );
    expect(
      Object.keys(doc.paths).some(
        (path) => path.includes('refund') || path.includes('oauth'),
      ),
    ).toBe(false);
  });
});
