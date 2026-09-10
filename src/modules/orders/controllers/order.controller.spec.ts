import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';
import { Server } from 'node:http';
import { GlobalValidationPipe } from '../../../common/pipes/global-validation.pipe';
import { OrderController } from './order.controller';
import { OrderService } from '../services/order.service';

describe('OrderController contract', () => {
  let app: INestApplication;
  const service = { create: jest.fn(), list: jest.fn(), detail: jest.fn() };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [OrderController],
      providers: [{ provide: OrderService, useValue: service }],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new GlobalValidationPipe());
    await app.init();
  });
  afterAll(() => app.close());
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
          customization: {
            $ref: '#/components/schemas/OrderItemCustomizationResponseDto',
          },
        },
      },
    });
  });
  it('rejects an empty cart', () =>
    // Nest exposes the adapter server as `any`; supertest validates it at runtime.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    request(app.getHttpServer<Server>())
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
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    request(app.getHttpServer<Server>())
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
        items: [{ productId: '66b1c191e25b504f8f123456', quantity: 0 }],
        grandTotal: 1,
      })
      .expect(400));
  it.each([
    { spotifyLink: 'https://example.com/track/123456' },
    { images: ['https://firebase.example/custom.png', 42] },
  ])('rejects invalid customization input', (customization) =>
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    request(app.getHttpServer<Server>())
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
            productId: '66b1c191e25b504f8f123456',
            quantity: 1,
            customization,
          },
        ],
      })
      .expect(400),
  );
});
