import { Body, Controller, Logger, Post, Req } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { IsString } from 'class-validator';
import type { Request } from 'express';
import request from 'supertest';
import { GlobalValidationPipe } from '../../../common/pipes/global-validation.pipe';
import { ResponseInterceptor } from '../../../common/interceptors/response.interceptor';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { PAYMENT_JSON_BODY_LIMIT_BYTES } from '../constants/payment.constants';
import { configurePaymentBodyParser } from './payment-body-parser';

class ExistingBodyDto {
  @IsString() name!: string;
}

// Test-only routes: no webhook controller is exposed by the Phase 1 application.
@Controller()
class ParserProbeController {
  @Post('payments/phonepe/webhook')
  webhook(@Req() req: RawBodyRequest<Request>) {
    return { raw: req.rawBody?.toString('hex') };
  }
  @Post('existing')
  existing(@Body() body: ExistingBodyDto) {
    return body;
  }
}

describe('Raw webhook body preparation', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [ParserProbeController],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>({
      rawBody: true,
    });
    configurePaymentBodyParser(app);
    app.useGlobalPipes(new GlobalValidationPipe());
    app.useGlobalInterceptors(new ResponseInterceptor());
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });
  it('preserves original whitespace and UTF-8 bytes without strict webhook DTO parsing', async () => {
    const raw = '{  "event": "checkout.order.completed", "unknown": "₹" }\n';
    const response = await request(app.getHttpServer())
      .post('/payments/phonepe/webhook')
      .set('Content-Type', 'application/json')
      .send(raw)
      .expect(201);
    expect(response.body as unknown).toMatchObject({
      success: true,
      data: { raw: Buffer.from(raw).toString('hex') },
    });
  });
  it('retains ordinary JSON validation and success envelopes', async () => {
    const response = await request(app.getHttpServer())
      .post('/existing')
      .send({ name: 'Guest' })
      .expect(201);
    expect(response.body as unknown).toMatchObject({
      success: true,
      data: { name: 'Guest' },
    });
    await request(app.getHttpServer())
      .post('/existing')
      .send({ name: 'Guest', price: 1 })
      .expect(400);
  });
  it('rejects malformed JSON and bodies above the existing 100 KiB ceiling', async () => {
    await request(app.getHttpServer())
      .post('/payments/phonepe/webhook')
      .set('Content-Type', 'application/json')
      .send('{broken')
      .expect(400);
    const log = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    try {
      // Existing AllExceptionsFilter treats Express size errors as non-HttpException.
      // Preserve that baseline and document it; do not silently change other APIs.
      const response = await request(app.getHttpServer())
        .post('/payments/phonepe/webhook')
        .send({ payload: 'x'.repeat(PAYMENT_JSON_BODY_LIMIT_BYTES) })
        .expect(500);
      expect(response.body as unknown).toMatchObject({
        success: false,
        errorCode: 'INTERNAL_SERVER_ERROR',
      });
    } finally {
      log.mockRestore();
    }
  });
});
