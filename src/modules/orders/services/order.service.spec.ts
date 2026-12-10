import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { model, Types } from 'mongoose';
import { PRODUCT_STATUS } from '../../../common/constants/product-status.constant';
import { CreateOrderDto } from '../dto/create-order.dto';
import { OrderQueryDto } from '../dto/order-query.dto';
import { OrderItemCustomization } from '../interfaces/order.interface';
import { Order, OrderSchema } from '../schemas/order.schema';
import { PaymentMethod, PaymentStatus } from '../enums/order-status.enum';
import { OrderAccessService } from './order-access.service';
import { OrderService } from './order.service';
import { OrderEmailService } from '../../notifications/services/order-email.service';

const variant = {
  sku: 'TEA-SMALL',
  name: 'Small gift',
  attributes: { size: 'Small' },
  price: 599,
  imageUrl: 'https://example.com/variant.jpg',
  isActive: true,
  isAvailable: true,
};
const product = {
  _id: new Types.ObjectId(),
  name: 'Unrelated base name',
  slug: 'tea',
  images: [{ url: 'https://example.com/product.jpg', position: 0 }],
  variants: [variant],
  pricing: 9999,
  status: PRODUCT_STATUS.ACTIVE,
  isAvailable: true,
  customization: { text: true, images: true, spotifyLink: true },
};
const key = '86b155a8-7ce8-4fb6-81bd-f183caee6478';
const image =
  'https://firebasestorage.googleapis.com/v0/b/example/o/image.png?alt=media&token=abc';
const spotifyLink = 'https://open.spotify.com/track/123456?si=abc';
const dto: CreateOrderDto = Object.assign(new CreateOrderDto(), {
  customer: { name: 'Guest', phone: '+919876543210' },
  shipping: {
    fullName: 'Guest',
    phone: '+919876543210',
    addressLine1: 'One Street',
    city: 'Delhi',
    state: 'Delhi',
    postalCode: '110001',
    country: 'IN',
  },
  items: [{ variantSku: variant.sku, quantity: 2 }],
});
const OrderModel = model<Order>('CheckoutServiceTestOrder', OrderSchema);

type TestCatalogProduct = Omit<typeof product, 'status'> & { status: string };

function setup(products: TestCatalogProduct[] = [product]) {
  const created: Order[] = [];
  const config = new ConfigService({
    orderAccessSecret: 'unit-test-secret-not-for-production-123456789',
  });
  const access = new OrderAccessService(config);
  const repository = {
    findByIdempotency: jest
      .fn<Promise<Order | null>, [string, string]>()
      .mockResolvedValue(null),
    create: jest.fn(async (value: Partial<Order>) => {
      const order = new OrderModel({
        ...value,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      await order.validate();
      created.push(order.toObject<Order>({ flattenMaps: true }));
      return order;
    }),
    list: jest.fn().mockResolvedValue({ items: [], total: 0 }),
    findAuthorized: jest.fn<Promise<Order | null>, [string, string]>(),
  };
  const query = {
    select: jest.fn(),
    lean: jest.fn(),
    exec: jest.fn().mockResolvedValue(products),
  };
  query.select.mockReturnValue(query);
  query.lean.mockReturnValue(query);
  const productModel = { find: jest.fn().mockReturnValue(query) };
  const customers = { addOrder: jest.fn().mockResolvedValue(undefined) };
  const orderEmails = {
    enqueueAndDispatchOrderConfirmation: jest
      .fn<Promise<void>, [Order]>()
      .mockResolvedValue(undefined),
    enqueueAndDispatchByOrderId: jest
      .fn<Promise<void>, [Types.ObjectId]>()
      .mockResolvedValue(undefined),
  };
  return {
    service: new OrderService(
      repository as never,
      access,
      customers as never,
      productModel as never,
      { resolve: jest.fn().mockResolvedValue(undefined) } as never,
      orderEmails as unknown as OrderEmailService,
    ),
    repository,
    productModel,
    created,
    customers,
    access,
    orderEmails,
  };
}
function customized(customization: OrderItemCustomization): CreateOrderDto {
  return { ...dto, items: [{ ...dto.items[0]!, customization }] };
}
function user(customerId = new Types.ObjectId().toString()) {
  return {
    customerId,
    firebaseUid: 'uid-1',
    phone: '+919876543210',
    name: 'Customer',
  };
}

describe('OrderService variant-first checkout', () => {
  let errorLog: jest.SpyInstance;
  beforeEach(() => {
    errorLog = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('preserves integer rupees in storage and responses without duplicating Product fields', async () => {
    const context = setup();
    const response = await context.service.create(dto, key);
    expect(context.created[0]!.pricing).toEqual({
      currency: 'INR',
      subtotal: 1198,
      shippingFee: 0,
      discount: 0,
      grandTotal: 1198,
    });
    expect(response.order.items).toEqual([
      {
        variantSnapshot: {
          sku: variant.sku,
          name: variant.name,
          price: 599,
          attributes: variant.attributes,
          imageUrl: variant.imageUrl,
        },
        quantity: 2,
        subtotal: 1198,
        customization: undefined,
      },
    ]);
    for (const field of [
      'productId',
      'name',
      'slug',
      'unitPrice',
      'attributes',
      'imageUrl',
    ])
      expect(context.created[0]!.items[0]).not.toHaveProperty(field);
    expect(response.accessToken).toBe(context.access.derive(key));
    expect(context.created[0]!.accessTokenHash).toBe(
      context.access.hash(response.accessToken),
    );
    expect(context.created[0]).not.toHaveProperty('accessToken');
  });

  it.each([
    [PaymentMethod.COD, 0, 1198],
    [PaymentMethod.UPI, 1198, 0],
    [PaymentMethod.PARTIAL_COD, 359.4, 838.6],
  ] as const)(
    'persists the %s online/COD split without changing the Order total',
    async (method, onlineAmount, codAmount) => {
      const context = setup();
      const result = await context.service.create(
        { ...dto, paymentMethod: method },
        key,
      );
      expect(context.created[0]!.pricing.grandTotal).toBe(1198);
      expect(context.created[0]!.payment).toMatchObject({
        method,
        status: PaymentStatus.PENDING,
        onlineAmount,
        codAmount,
      });
      expect(result.order.payment).toEqual({
        method,
        status: PaymentStatus.PENDING,
        onlineAmount,
        codAmount,
      });
    },
  );

  it.each([
    { text: '  Exact text\n♥  ' },
    { image },
    { spotifyLink },
    { text: 'A', image },
    { text: 'A', spotifyLink },
    { image, spotifyLink },
    { text: '  Exact text  ', image, spotifyLink },
  ])(
    'stores and returns any supported customization combination: %j',
    async (customization) => {
      const context = setup();
      const result = await context.service.create(
        customized(customization),
        key,
      );
      expect(context.created[0]!.items[0]).toMatchObject({ customization });
      expect(result.order.items).toEqual(
        expect.arrayContaining([expect.objectContaining({ customization })]),
      );
    },
  );

  it('keeps differently customized lines of the same variant separate', async () => {
    const context = setup();
    const first = { text: 'Alice', image };
    const second = { text: 'Bob', spotifyLink };
    const body = {
      ...dto,
      items: [
        {
          variantSku: variant.sku,
          quantity: 1,
          customization: first,
        },
        {
          variantSku: variant.sku,
          quantity: 3,
          customization: second,
        },
      ],
    };
    const response = await context.service.create(body, key);
    expect(response.order.items).toHaveLength(2);
    expect(context.created[0]!.items).toMatchObject([
      { customization: first },
      { customization: second },
    ]);
    expect(context.created[0]!.pricing.grandTotal).toBe(2396);
    first.text = 'Changed client object';
    expect(context.created[0]!.items[0]).toMatchObject({
      customization: { text: 'Alice' },
    });
  });

  it('batches multiple products and keeps independent customizations', async () => {
    const secondVariant = {
      ...variant,
      sku: 'TEA-LARGE',
      price: 10,
      name: 'Second',
      attributes: { size: 'Large' },
    };
    const second = {
      ...product,
      _id: new Types.ObjectId(),
      variants: [secondVariant],
    };
    const context = setup([product, second]);
    await context.service.create(
      {
        ...dto,
        items: [
          {
            variantSku: variant.sku,
            quantity: 1,
            customization: { text: 'A' },
          },
          {
            variantSku: secondVariant.sku,
            quantity: 2,
            customization: { image },
          },
        ],
      },
      key,
    );
    expect(context.productModel.find).toHaveBeenCalledTimes(1);
    expect(context.productModel.find).toHaveBeenCalledWith({
      'variants.sku': { $in: [variant.sku, secondVariant.sku] },
    });
    expect(context.created[0]!.pricing).toEqual({
      currency: 'INR',
      subtotal: 619,
      shippingFee: 40,
      discount: 0,
      grandTotal: 659,
    });
    expect(context.created[0]!.items).toMatchObject([
      { customization: { text: 'A' } },
      { customization: { image } },
    ]);
  });

  it('never substitutes a Product image when a variant image is absent', async () => {
    const context = setup([
      { ...product, variants: [{ ...variant, imageUrl: '' }] },
    ]);
    await context.service.create(dto, key);
    expect(context.created[0]!.items[0]).toHaveProperty('variantSnapshot');
    expect(context.created[0]!.items[0]).not.toHaveProperty(
      'variantSnapshot.imageUrl',
    );
  });

  it('uses the permanent SKU without requiring a variant subdocument ID', async () => {
    const context = setup();
    await context.service.create(
      {
        ...dto,
        items: [{ variantSku: variant.sku, quantity: 1 }],
      },
      key,
    );
    expect(context.created[0]!.items[0]).toMatchObject({
      variantSnapshot: { sku: variant.sku },
    });
    expect(context.created[0]!.items[0]).not.toHaveProperty(
      'variantSnapshot.variantId',
    );
    expect(context.productModel.find).toHaveBeenCalledWith({
      'variants.sku': { $in: [variant.sku] },
    });
  });

  it.each([
    ['Variant not found', 'VARIANT_NOT_FOUND', []],
    [
      'Variant inactive',
      'VARIANT_INACTIVE',
      [{ ...product, variants: [{ ...variant, isActive: false }] }],
    ],
    [
      'Variant unavailable',
      'VARIANT_UNAVAILABLE',
      [{ ...product, variants: [{ ...variant, isAvailable: false }] }],
    ],
    [
      'Product unavailable',
      'PRODUCT_UNAVAILABLE',
      [{ ...product, isAvailable: false }],
    ],
    [
      'Product unavailable',
      'PRODUCT_UNAVAILABLE',
      [{ ...product, status: PRODUCT_STATUS.INACTIVE }],
    ],
  ])(
    'returns precise availability error %s',
    async (message, errorCode, products) => {
      const context = setup(products);
      await expect(context.service.create(dto, key)).rejects.toMatchObject({
        response: { message, errorCode },
      });
      expect(context.repository.create).not.toHaveBeenCalled();
    },
  );

  it('rejects duplicate catalog variant SKUs instead of choosing a Product', async () => {
    const context = setup([product, { ...product, _id: new Types.ObjectId() }]);
    await expect(context.service.create(dto, key)).rejects.toMatchObject({
      errorCode: 'DUPLICATE_VARIANT_SKU',
      status: 500,
    });
  });

  it.each([{ text: 'Hi' }, { image }, { spotifyLink }])(
    'rejects unsupported customization: %j',
    async (customization) => {
      const context = setup([
        {
          ...product,
          customization: { text: false, images: false, spotifyLink: false },
        },
      ]);
      await expect(
        context.service.create(customized(customization), key),
      ).rejects.toMatchObject({
        errorCode: 'CUSTOMIZATION_NOT_SUPPORTED',
        status: 422,
      });
    },
  );

  it.each([
    '',
    'data:image/png;base64,abc',
    'blob:https://example.com/id',
    'http://example.com/image.jpg',
  ])('rejects a missing upload %s', async (image) => {
    const context = setup();
    await expect(
      context.service.create(customized({ image }), key),
    ).rejects.toMatchObject({ errorCode: 'IMAGE_UPLOAD_MISSING', status: 400 });
  });

  it.each([
    '',
    'https://example.com/track/abc',
    'https://open.spotify.com/',
    'https://open.spotify.com/track/abc extra',
  ])('rejects invalid Spotify link %s', async (spotifyLink) => {
    const context = setup();
    await expect(
      context.service.create(customized({ spotifyLink }), key),
    ).rejects.toMatchObject({ errorCode: 'INVALID_SPOTIFY_LINK', status: 400 });
  });

  it.each([undefined, -1, 10.251, NaN, Infinity])(
    'rejects invalid variant price %s without using base pricing',
    async (price) => {
      const context = setup([
        { ...product, variants: [{ ...variant, price: price as number }] },
      ]);
      await expect(context.service.create(dto, key)).rejects.toMatchObject({
        errorCode: 'INVALID_VARIANT_PRICE',
        status: 422,
      });
    },
  );

  it('preserves explicit zero variant price', async () => {
    const context = setup([
      { ...product, variants: [{ ...variant, price: 0 }] },
    ]);
    await context.service.create(dto, key);
    expect(context.created[0]!.pricing).toMatchObject({
      subtotal: 0,
      shippingFee: 40,
      grandTotal: 40,
    });
  });

  it('does not reprice or reread catalog on exact replay', async () => {
    const context = setup();
    const first = await context.service.create(dto, key);
    context.repository.findByIdempotency.mockResolvedValue(context.created[0]!);
    const repeated = await context.service.create(dto, key);
    expect(repeated).toEqual(first);
    expect(context.repository.create).toHaveBeenCalledTimes(1);
    expect(context.productModel.find).toHaveBeenCalledTimes(1);
  });

  it('replays requests with reordered object keys', async () => {
    const context = setup();
    await context.service.create({ ...dto, metadata: { a: 1, b: 2 } }, key);
    context.repository.findByIdempotency.mockResolvedValue(context.created[0]!);
    await context.service.create({ ...dto, metadata: { b: 2, a: 1 } }, key);
    expect(context.repository.create).toHaveBeenCalledTimes(1);
  });

  it('conflicts on changed customization using same key/scope', async () => {
    const context = setup();
    await context.service.create(customized({ text: 'A' }), key);
    context.repository.findByIdempotency.mockResolvedValue(context.created[0]!);
    await expect(
      context.service.create(customized({ text: 'B' }), key),
    ).rejects.toMatchObject({ errorCode: 'IDEMPOTENCY_CONFLICT', status: 409 });
  });

  it('recovers a duplicate-key insert race by scoped replay', async () => {
    const context = setup();
    const first = await context.service.create(dto, key);
    context.repository.findByIdempotency
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(context.created[0]!);
    context.repository.create.mockRejectedValueOnce({ code: 11000 });
    const repeated = await context.service.create(dto, key);
    expect(repeated).toEqual(first);
    expect(context.created).toHaveLength(1);
  });

  it('preserves conflicting fingerprints during duplicate-key recovery', async () => {
    const context = setup();
    await context.service.create(dto, key);
    context.repository.findByIdempotency
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(context.created[0]!);
    context.repository.create.mockRejectedValueOnce({ code: 11000 });
    await expect(
      context.service.create(customized({ text: 'B' }), key),
    ).rejects.toMatchObject({ errorCode: 'IDEMPOTENCY_CONFLICT', status: 409 });
  });

  it('reuses supplied guest token and scopes subsequent orders by its hash', async () => {
    const context = setup();
    const token = context.access.derive('existing-scope');
    const response = await context.service.create(dto, key, token);
    expect(response.accessToken).toBe(token);
    expect(context.repository.findByIdempotency).toHaveBeenCalledWith(
      context.access.hash(token),
      context.access.hash(key),
    );
  });

  it('rejects malformed supplied token before database lookup', async () => {
    const context = setup();
    await expect(
      context.service.create(dto, key, 'invalid'),
    ).rejects.toMatchObject({ status: 401 });
    expect(context.repository.findByIdempotency).not.toHaveBeenCalled();
  });

  it('keeps stored snapshots independent of subsequent catalog edits', async () => {
    const editable = {
      ...product,
      variants: [{ ...variant, attributes: { size: 'Small' } }],
    };
    const context = setup([editable]);
    await context.service.create(customized({ text: 'Captured' }), key);
    editable.variants[0]!.name = 'New name';
    editable.variants[0]!.price = 1;
    editable.variants[0]!.attributes.size = 'Changed';
    editable.variants[0]!.imageUrl = 'https://example.com/new.jpg';
    context.repository.findAuthorized.mockResolvedValue(context.created[0]!);
    const detail = await context.service.detail(
      context.created[0]!.orderNumber,
      context.access.derive(key),
    );
    expect(detail.items).toMatchObject([
      {
        variantSnapshot: {
          name: variant.name,
          price: 599,
          attributes: { size: 'Small' },
          imageUrl: variant.imageUrl,
        },
        customization: { text: 'Captured' },
      },
    ]);
  });

  it('links authenticated checkout and repairs same-owner linkage by replay', async () => {
    const context = setup();
    const currentUser = user();
    await context.service.create(dto, key, undefined, currentUser);
    expect(context.customers.addOrder).toHaveBeenCalledWith(
      currentUser.customerId,
      context.created[0]!._id,
    );
    context.repository.findByIdempotency.mockResolvedValue(context.created[0]!);
    await context.service.create(dto, key, undefined, currentUser);
    expect(context.customers.addOrder).toHaveBeenCalledTimes(2);
  });

  it('does not add another Customer history on authenticated replay', async () => {
    const context = setup();
    await context.service.create(dto, key, undefined, user());
    context.repository.findByIdempotency.mockResolvedValue(context.created[0]!);
    context.customers.addOrder.mockClear();
    await context.service.create(dto, key, undefined, user());
    expect(context.customers.addOrder).not.toHaveBeenCalled();
  });

  it('does not implicitly claim a guest Order during authenticated replay', async () => {
    const context = setup();
    await context.service.create(dto, key);
    context.repository.findByIdempotency.mockResolvedValue(context.created[0]!);
    await context.service.create(dto, key, undefined, user());
    expect(context.customers.addOrder).not.toHaveBeenCalled();
  });

  it('returns persisted checkout success even if optional Customer linkage fails', async () => {
    const context = setup();
    context.customers.addOrder.mockRejectedValue(
      new Error('DB temporarily unavailable'),
    );
    const result = await context.service.create(dto, key, undefined, user());
    expect(result.accessToken).toBe(context.access.derive(key));
    expect(context.created).toHaveLength(1);
    expect(errorLog).toHaveBeenCalled();
  });

  it('reports unexpected insert failure as 500, not an idempotency conflict', async () => {
    const context = setup();
    context.repository.create.mockRejectedValue(new Error('DB unavailable'));
    await expect(context.service.create(dto, key)).rejects.toMatchObject({
      errorCode: 'ORDER_CREATE_FAILED',
      status: 500,
    });
  });

  it('retries public number collisions without changing scope or pricing', async () => {
    const context = setup();
    context.repository.create.mockRejectedValueOnce({
      code: 11000,
      keyPattern: { orderNumber: 1 },
    });
    await context.service.create(dto, key);
    expect(context.repository.create).toHaveBeenCalledTimes(2);
    expect(context.created).toHaveLength(1);
    expect(context.created[0]!.pricing.grandTotal).toBe(1198);
  });

  it('caps public number retries and returns a precise conflict', async () => {
    const context = setup();
    context.repository.create.mockRejectedValue({
      code: 11000,
      keyPattern: { orderNumber: 1 },
    });
    await expect(context.service.create(dto, key)).rejects.toMatchObject({
      errorCode: 'ORDER_CREATE_CONFLICT',
      status: 409,
    });
    expect(context.repository.create).toHaveBeenCalledTimes(3);
  });

  it('uses token-scoped reads and pagination without Product queries', async () => {
    const context = setup();
    const token = context.access.derive(key);
    await expect(
      context.service.detail('unknown', token),
    ).rejects.toMatchObject({ errorCode: 'ORDER_NOT_FOUND' });
    expect(context.repository.findAuthorized).toHaveBeenCalledWith(
      'unknown',
      context.access.hash(token),
    );
    const result = await context.service.list(
      token,
      Object.assign(new OrderQueryDto(), { page: 2, limit: 5 }),
    );
    expect(result.meta).toMatchObject({ page: 2, limit: 5, totalItems: 0 });
    expect(context.productModel.find).not.toHaveBeenCalled();
  });

  it('triggers confirmation email once for new COD orders and never on idempotent replay', async () => {
    const context = setup();
    const codDto = Object.assign(new CreateOrderDto(), {
      ...dto,
      paymentMethod: PaymentMethod.COD,
    });

    await context.service.create(codDto, key);
    expect(
      context.orderEmails.enqueueAndDispatchOrderConfirmation,
    ).toHaveBeenCalledTimes(1);
    expect(
      context.orderEmails.enqueueAndDispatchOrderConfirmation,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        orderNumber: context.created[0]!.orderNumber,
      }),
    );

    context.repository.findByIdempotency.mockResolvedValue(context.created[0]!);
    await context.service.create(codDto, key);
    expect(
      context.orderEmails.enqueueAndDispatchOrderConfirmation,
    ).toHaveBeenCalledTimes(1);
  });

  it.each([PaymentMethod.UPI, PaymentMethod.PARTIAL_COD])(
    'does not trigger confirmation email at order creation for %s',
    async (paymentMethod) => {
      const context = setup();
      const onlineDto = Object.assign(new CreateOrderDto(), {
        ...dto,
        paymentMethod,
      });

      await context.service.create(onlineDto, key);
      expect(
        context.orderEmails.enqueueAndDispatchOrderConfirmation,
      ).not.toHaveBeenCalled();
      expect(
        context.orderEmails.enqueueAndDispatchByOrderId,
      ).not.toHaveBeenCalled();
    },
  );
});
