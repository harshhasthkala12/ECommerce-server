import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { model } from 'mongoose';
import { Server } from 'node:http';
import request from 'supertest';
import { GlobalValidationPipe } from '../../../common/pipes/global-validation.pipe';
import { ResponseInterceptor } from '../../../common/interceptors/response.interceptor';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { PRODUCT_STATUS } from '../../../common/constants/product-status.constant';
import { Product, ProductSchema } from '../../product/schemas/product.schema';
import { CustomerService } from '../../customers/services/customer.service';
import { Order, OrderSchema } from '../schemas/order.schema';
import { OrderRepository } from '../repositories/order.repository';
import { OrderAccessService } from '../services/order-access.service';
import { OrderService } from '../services/order.service';
import { OrderDiscountService } from '../services/order-discount.service';
import { OrderController } from './order.controller';

const ProductModel = model<Product>('WorkflowProduct', ProductSchema);
const OrderModel = model<Order>('WorkflowOrder', OrderSchema);

/** Exercises real HTTP/DTO/service/crypto/schema/mapper; DB operations are in memory. */
describe('Guest checkout workflow', () => {
  let app: INestApplication;
  let products: Product[];
  let saved: Order[];
  const key = '86b155a8-7ce8-4fb6-81bd-f183caee6478';
  const config = new ConfigService({
    orderAccessSecret: 'workflow-test-secret-not-for-production-123456789',
  });
  const repository = {
    findByIdempotency: (accessTokenHash: string, idempotencyKeyHash: string) =>
      Promise.resolve(
        saved.find(
          (order) =>
            order.accessTokenHash === accessTokenHash &&
            order.idempotencyKeyHash === idempotencyKeyHash,
        ) ?? null,
      ),
    create: async (data: Partial<Order>) => {
      const order = new OrderModel({
        ...data,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      await order.validate();
      // Atomic check/commit simulates the deployed unique index, not a live database.
      if (
        saved.some(
          (row) =>
            row.accessTokenHash === data.accessTokenHash &&
            row.idempotencyKeyHash === data.idempotencyKeyHash,
        )
      )
        throw Object.assign(new Error('Duplicate idempotency scope'), {
          code: 11000,
        });
      saved.push(order.toObject<Order>({ flattenMaps: true }));
      return order;
    },
    findAuthorized: (orderNumber: string, accessTokenHash: string) =>
      Promise.resolve(
        saved.find(
          (order) =>
            order.orderNumber === orderNumber &&
            order.accessTokenHash === accessTokenHash,
        ) ?? null,
      ),
    list: (accessTokenHash: string) => {
      const items = saved.filter(
        (order) => order.accessTokenHash === accessTokenHash,
      );
      return Promise.resolve({ items, total: items.length });
    },
  };
  const productModel = {
    find: () => {
      const query = {
        select: () => query,
        lean: () => query,
        exec: () => Promise.resolve(products),
      };
      return query;
    },
  };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [OrderController],
      providers: [
        OrderService,
        OrderAccessService,
        {
          provide: OrderDiscountService,
          useValue: { resolve: async () => undefined },
        },
        { provide: ConfigService, useValue: config },
        { provide: OrderRepository, useValue: repository },
        { provide: CustomerService, useValue: { addOrder: jest.fn() } },
        { provide: getModelToken(Product.name), useValue: productModel },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new GlobalValidationPipe());
    app.useGlobalInterceptors(new ResponseInterceptor());
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  });
  beforeEach(async () => {
    saved = [];
    const product = new ProductModel({
      name: 'Ignored base name',
      slug: 'gift',
      pricing: 99999,
      category: '66b1c191e25b504f8f123456',
      status: PRODUCT_STATUS.ACTIVE,
      customization: { text: true, images: true, spotifyLink: true },
      variants: [
        {
          sku: 'GIFT',
          name: 'Actual variant',
          price: 599,
          attributes: { size: 'S' },
        },
      ],
    });
    await product.validate();
    products = [product.toObject<Product>({ flattenMaps: true })];
    // Match the deployed legacy catalog: valid SKUs, no variant subdocument IDs.
    for (const variant of products[0]!.variants)
      delete (variant as { _id?: unknown })._id;
  });
  afterAll(async () => app.close());

  function payload() {
    const variant = products[0]?.variants[0];
    if (!variant?.sku) throw new Error('Test variant SKU missing');
    const variantSku = variant.sku;
    return {
      customer: { name: 'Guest', phone: '+919876543210' },
      shipping: {
        fullName: 'Guest',
        phone: '+919876543210',
        addressLine1: 'Street',
        city: 'Delhi',
        state: 'Delhi',
        postalCode: '110001',
        country: 'IN',
      },
      items: [
        { variantSku, quantity: 1, customization: { text: '  Alice  ' } },
        {
          variantSku,
          quantity: 2,
          customization: {
            image:
              'https://firebasestorage.googleapis.com/v0/b/example/o/photo.png?alt=media&token=abc',
          },
        },
      ],
    };
  }
  function submit(body: unknown) {
    return request(app.getHttpServer<Server>() as Server)
      .post('/orders')
      .set('Idempotency-Key', key)
      .send(body);
  }

  it('creates customized lines, replays after catalog removal, then reads within guest scope', async () => {
    const body = payload();
    const first = await submit(body).expect(201);
    const firstBody = first.body as {
      success: boolean;
      data: {
        accessToken: string;
        order: { orderNumber: string; items: unknown[]; pricing: unknown };
      };
    };
    expect(firstBody.success).toBe(true);
    expect(firstBody.data.order.items).toMatchObject([
      {
        variantSnapshot: {
          sku: 'GIFT',
          name: 'Actual variant',
          price: 599,
          attributes: { size: 'S' },
        },
        customization: { text: '  Alice  ' },
      },
      { quantity: 2, customization: body.items[1]!.customization },
    ]);
    expect(firstBody.data.order.items[0]).not.toHaveProperty(
      'variantSnapshot.imageUrl',
    );
    expect(firstBody.data.order.pricing).toEqual({
      currency: 'INR',
      subtotal: 1797,
      shippingFee: 0,
      discount: 0,
      grandTotal: 1797,
    });
    const token = firstBody.data.accessToken;
    expect(token).toBe(new OrderAccessService(config).derive(key));
    products = [];
    const replay = await submit(body).expect(201);
    expect((replay.body as { data: unknown }).data).toEqual(firstBody.data);
    expect(saved).toHaveLength(1);
    await submit({
      ...body,
      items: [{ ...body.items[0]!, customization: { text: 'Changed' } }],
    }).expect(409);
    const number = firstBody.data.order.orderNumber;
    const detail = await request(app.getHttpServer<Server>() as Server)
      .get(`/orders/${number}`)
      .set('X-Order-Access-Token', token)
      .expect(200);
    expect((detail.body as { data: unknown }).data).toEqual(
      firstBody.data.order,
    );
    const list = await request(app.getHttpServer<Server>() as Server)
      .get('/orders')
      .set('X-Order-Access-Token', token)
      .expect(200);
    expect(list.body as unknown).toMatchObject({
      success: true,
      data: { meta: { totalItems: 1 }, items: [firstBody.data.order] },
    });
    await request(app.getHttpServer<Server>() as Server)
      .get(`/orders/${number}`)
      .expect(401);
    await request(app.getHttpServer<Server>() as Server)
      .get(`/orders/${number}`)
      .set('X-Order-Access-Token', 'b'.repeat(43))
      .expect(404);
  });

  it('concurrent identical requests produce one in-memory indexed commit and same token/order', async () => {
    const body = payload();
    const [a, b] = await Promise.all([
      submit(body).expect(201),
      submit(body).expect(201),
    ]);
    expect((a.body as { data: unknown }).data).toEqual(
      (b.body as { data: unknown }).data,
    );
    expect(saved).toHaveLength(1);
  });
});
