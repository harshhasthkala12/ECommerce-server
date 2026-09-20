import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';
import { Server } from 'node:http';
import { GlobalValidationPipe } from '../../../common/pipes/global-validation.pipe';
import { OrderController } from './order.controller';
import { OrderService } from '../services/order.service';
import { ResponseInterceptor } from '../../../common/interceptors/response.interceptor';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';

describe('OrderController contract', () => {
  let app: INestApplication;
  const service = { create: jest.fn(), list: jest.fn(), detail: jest.fn() };
  const validBody = {
    customer: { name: 'A', phone: '+919876543210' },
    shipping: {
      fullName: 'A',
      phone: '+919876543210',
      addressLine1: 'Street',
      city: 'Delhi',
      state: 'Delhi',
      postalCode: '110001',
      country: 'IN',
    },
    items: [{ variantSku: 'HHK-267-001', quantity: 1 }],
  };
  afterEach(() => jest.clearAllMocks());
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [OrderController],
      providers: [{ provide: OrderService, useValue: service }],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new GlobalValidationPipe());
    app.useGlobalInterceptors(new ResponseInterceptor());
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  });
  afterAll(() => app.close());
  it('accepts the SKU contract and preserves exact SKU and customization text', async () => {
    service.create.mockResolvedValueOnce({
      order: { orderNumber: 'ORD-test' },
      accessToken: 'a'.repeat(43),
    });
    await request(app.getHttpServer<Server>() as Server)
      .post('/orders')
      .set('Idempotency-Key', '86b155a8-7ce8-4fb6-81bd-f183caee6478')
      .send({
        ...validBody,
        items: [
          {
            variantSku: validBody.items[0]!.variantSku,
            quantity: '2',
            customization: { text: '  Exact\ntext  ' },
          },
        ],
      })
      .expect(201)
      .expect(({ body }: { body: unknown }) => {
        expect(body).toMatchObject({
          success: true,
          data: {
            order: { orderNumber: 'ORD-test' },
            accessToken: 'a'.repeat(43),
          },
        });
      });
    expect(service.create).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentMethod: 'cod',
        items: [
          expect.objectContaining({
            variantSku: validBody.items[0]!.variantSku,
            quantity: 2,
            customization: { text: '  Exact\ntext  ' },
          }),
        ],
      }),
      '86b155a8-7ce8-4fb6-81bd-f183caee6478',
      undefined,
      undefined,
    );
  });
  it.each([
    { ...validBody, customer: undefined },
    { ...validBody, shipping: undefined },
    { ...validBody, paymentMethod: null },
    { ...validBody, paymentMethod: 'phonepe' },
    { ...validBody, items: [{ quantity: 1 }] },
    {
      ...validBody,
      items: [{ variantId: '66b1c191e25b504f8f123456', quantity: 1 }],
    },
    { ...validBody, items: [{ variantSku: 42, quantity: 1 }] },
    { ...validBody, items: [{ variantSku: '', quantity: 1 }] },
    { ...validBody, items: [{ variantSku: 'invalid sku', quantity: 1 }] },
    {
      ...validBody,
      items: [
        { ...validBody.items[0]!, productId: '66b1c191e25b504f8f123456' },
      ],
    },
    { ...validBody, items: [{ ...validBody.items[0]!, customization: null }] },
  ])(
    'rejects invalid or obsolete contract before service: %j',
    async (body) => {
      await request(app.getHttpServer<Server>() as Server)
        .post('/orders')
        .set('Idempotency-Key', '86b155a8-7ce8-4fb6-81bd-f183caee6478')
        .send(body)
        .expect(400);
      expect(service.create).not.toHaveBeenCalled();
    },
  );
  it.each([undefined, 'bad-key', '86b155a8-7ce8-1fb6-81bd-f183caee6478'])(
    'preserves required UUID-v4 idempotency header: %s',
    async (key) => {
      const pending = request(app.getHttpServer<Server>() as Server)
        .post('/orders')
        .send(validBody);
      if (key) pending.set('Idempotency-Key', key);
      await pending.expect(400);
      expect(service.create).not.toHaveBeenCalled();
    },
  );
  it('generates Swagger paths for all order APIs', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('test').setVersion('1').build(),
    );
    expect(document.paths['/orders']?.post).toBeDefined();
    expect(document.paths['/orders']?.get).toBeDefined();
    expect(document.paths['/orders/{orderNumber}']?.get).toBeDefined();
    expect(document.components?.schemas).toMatchObject({
      CreateOrderItemDto: {
        properties: {
          customization: {
            $ref: '#/components/schemas/OrderItemCustomizationDto',
          },
        },
      },
      OrderItemResponseDto: {
        properties: {
          variantSnapshot: {
            oneOf: [
              { $ref: '#/components/schemas/OrderVariantSnapshotResponseDto' },
              {
                $ref: '#/components/schemas/LegacyOrderVariantSnapshotResponseDto',
              },
            ],
          },
          customization: {
            $ref: '#/components/schemas/OrderItemCustomizationResponseDto',
          },
        },
      },
    });
    expect(document.paths['/orders']?.post?.responses['201']).toMatchObject({
      content: {
        'application/json': {
          schema: { $ref: '#/components/schemas/CreateOrderApiResponseDto' },
        },
      },
    });
    expect(document.components?.schemas?.CreateOrderItemDto).toMatchObject({
      required: ['variantSku', 'quantity'],
    });
  });
  it('rejects an empty cart', () =>
    // Nest exposes the adapter server as `any`; supertest validates it at runtime.

    request(app.getHttpServer<Server>() as Server)
      .post('/orders')
      .set('Idempotency-Key', '86b155a8-7ce8-4fb6-81bd-f183caee6478')
      .send({
        customer: { name: 'A', phone: '+919876543210' },
        shipping: {
          fullName: 'A',
          phone: '+919876543210',
          addressLine1: 'Street',
          city: 'Delhi',
          state: 'Delhi',
          postalCode: '110001',
          country: 'IN',
        },
        items: [],
      })
      .expect(400));
  it('rejects invalid quantity and unknown total fields', () =>
    request(app.getHttpServer<Server>() as Server)
      .post('/orders')
      .set('Idempotency-Key', '86b155a8-7ce8-4fb6-81bd-f183caee6478')
      .send({
        customer: { name: 'A', phone: '+919876543210' },
        shipping: {
          fullName: 'A',
          phone: '+919876543210',
          addressLine1: 'Street',
          city: 'Delhi',
          state: 'Delhi',
          postalCode: '110001',
          country: 'IN',
        },
        items: [{ variantSku: 'HHK-267-001', quantity: 0 }],
        grandTotal: 1,
      })
      .expect(400));
  it.each([
    { spotifyLink: 'https://example.com/track/123456' },
    { image: 'data:image/png;base64,abc' },
    { text: 42 },
    { image: null },
    { spotifyLink: null },
    { images: ['https://example.com/a.png'] },
  ])('rejects invalid customization input', (customization) =>
    request(app.getHttpServer<Server>() as Server)
      .post('/orders')
      .set('Idempotency-Key', '86b155a8-7ce8-4fb6-81bd-f183caee6478')
      .send({
        customer: { name: 'A', phone: '+919876543210' },
        shipping: {
          fullName: 'A',
          phone: '+919876543210',
          addressLine1: 'Street',
          city: 'Delhi',
          state: 'Delhi',
          postalCode: '110001',
          country: 'IN',
        },
        items: [
          {
            variantSku: 'HHK-267-001',
            quantity: 1,
            customization,
          },
        ],
      })
      .expect(400),
  );
});
