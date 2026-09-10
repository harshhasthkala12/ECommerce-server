import { HttpStatus } from '@nestjs/common';
import { Types } from 'mongoose';
import { ApplicationException } from '../../../common/exceptions/application.exception';
import { PRODUCT_STATUS } from '../../../common/constants/product-status.constant';
import { PaymentMethod } from '../enums/order-status.enum';
import { OrderService } from './order.service';

const productId = new Types.ObjectId();
const product = {
  _id: productId,
  name: 'Tea',
  slug: 'tea',
  images: [{ url: 'tea.jpg' }],
  variants: [],
  pricing: 10.25,
  status: PRODUCT_STATUS.ACTIVE,
  isAvailable: true,
  customization: { text: false, images: false, spotifyLink: false },
};
const dto = {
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
  items: [{ productId: productId.toString(), quantity: 2 }],
  paymentMethod: PaymentMethod.COD,
};

function setup(products = [product]) {
  const created: Array<Record<string, unknown>> = [];
  const repository = {
    findByIdempotency: jest.fn().mockResolvedValue(null),
    create: jest.fn((value: Record<string, unknown>) => {
      created.push(value);
      return Promise.resolve({
        _id: new Types.ObjectId(),
        ...value,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }),
    list: jest.fn().mockResolvedValue({ items: [], total: 0 }),
    findAuthorized: jest.fn(),
  };
  const query = {
    select: jest.fn(),
    lean: jest.fn(),
    exec: jest.fn().mockResolvedValue(products),
  };
  query.select.mockReturnValue(query);
  query.lean.mockReturnValue(query);
  const productModel = { find: jest.fn().mockReturnValue(query) };
  const access = {
    derive: jest.fn().mockReturnValue('a'.repeat(43)),
    hash: jest.fn((value: string) => `hash:${value}`),
    require: jest.fn((raw: string) => ({ raw, hash: `hash:${raw}` })),
  };
  const customers = { addOrder: jest.fn().mockResolvedValue(undefined) };
  return {
    service: new OrderService(
      repository as never,
      access as never,
      customers as never,
      productModel as never,
    ),
    repository,
    productModel,
    created,
    customers,
  };
}

describe('OrderService', () => {
  it('creates a valid immutable snapshot and exact paise totals', async () => {
    const { service, created } = setup();
    const result = await service.create(dto, 'idempotency-key-1');
    expect(result.accessToken).toHaveLength(43);
    expect((created[0]!.pricing as { grandTotal: number }).grandTotal).toBe(
      2050,
    );
    expect((created[0]!.items as Array<{ name: string }>)[0]!.name).toBe('Tea');
  });
  it('persists and returns customization enabled by the product', async () => {
    const customization = {
      text: 'Happy Birthday',
      images: [
        'https://firebasestorage.googleapis.com/v0/b/example/custom.png',
      ],
      spotifyLink: 'https://open.spotify.com/track/123456',
    };
    const context = setup([
      {
        ...product,
        customization: { text: true, images: true, spotifyLink: true },
      },
    ]);

    const result = await context.service.create(
      {
        ...dto,
        items: [{ ...dto.items[0]!, customization }],
      },
      'idempotency-key-customization',
    );

    expect(
      (context.created[0]!.items as Array<{ customization: unknown }>)[0]
        ?.customization,
    ).toEqual(customization);
    expect(
      (result.order.items as Array<{ customization: unknown }>)[0]
        ?.customization,
    ).toEqual(customization);
  });
  it.each([
    [
      { text: 'Hello' },
      'TEXT_CUSTOMIZATION_NOT_ALLOWED',
      'Text customization is not allowed',
    ],
    [
      { images: [] },
      'IMAGE_CUSTOMIZATION_NOT_ALLOWED',
      'Image customization is not allowed',
    ],
    [
      { spotifyLink: '' },
      'SPOTIFY_CUSTOMIZATION_NOT_ALLOWED',
      'Spotify customization is not allowed',
    ],
  ])(
    'rejects a present customization field disabled by the product',
    async (customization, errorCode, message) => {
      const context = setup();

      await expect(
        context.service.create(
          {
            ...dto,
            items: [{ ...dto.items[0]!, customization }],
          },
          `idempotency-key-${errorCode}`,
        ),
      ).rejects.toMatchObject({
        errorCode,
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        response: { errorCode, message },
      });
      expect(context.repository.create).not.toHaveBeenCalled();
    },
  );
  it('fetches multiple products in one query', async () => {
    const second = { ...product, _id: new Types.ObjectId(), name: 'Coffee' };
    const { service, productModel } = setup([product, second]);
    await service.create(
      {
        ...dto,
        items: [
          { productId: productId.toString(), quantity: 1 },
          { productId: second._id.toString(), quantity: 1 },
        ],
      },
      'idempotency-key-2',
    );
    expect(productModel.find).toHaveBeenCalledTimes(1);
  });
  it('links authenticated checkout without changing the guest access response', async () => {
    const context = setup();
    const customerId = new Types.ObjectId().toString();
    const result = await context.service.create(
      dto,
      'idempotency-key-authenticated',
      undefined,
      {
        customerId,
        firebaseUid: 'uid-1',
        phone: '+919876543210',
        name: 'Customer',
      },
    );
    expect(result.accessToken).toHaveLength(43);
    expect(context.customers.addOrder).toHaveBeenCalledWith(
      customerId,
      expect.any(Types.ObjectId),
    );
    expect(
      (context.created[0]!.customer as { customerId: Types.ObjectId })
        .customerId,
    ).toEqual(new Types.ObjectId(customerId));
  });
  it('rejects a missing product without creating an order', async () => {
    const { service, repository } = setup([]);
    await expect(
      service.create(dto, 'idempotency-key-3'),
    ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
    expect(repository.create).not.toHaveBeenCalled();
  });
  it('rejects an inactive or unavailable product', async () => {
    const { service } = setup([
      { ...product, status: PRODUCT_STATUS.INACTIVE },
    ]);
    await expect(
      service.create(dto, 'idempotency-key-4'),
    ).rejects.toMatchObject({ status: HttpStatus.UNPROCESSABLE_ENTITY });
  });
  it('returns an exact idempotent replay', async () => {
    const first = setup();
    const response = await first.service.create(dto, 'idempotency-key-5');
    first.repository.findByIdempotency.mockResolvedValue({
      ...(first.created[0] as object),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const replay = await first.service.create(dto, 'idempotency-key-5');
    expect(replay.order).toEqual(response.order);
    expect(first.repository.create).toHaveBeenCalledTimes(1);
  });
  it('rejects idempotency key reuse for another payload', async () => {
    const context = setup();
    await context.service.create(dto, 'idempotency-key-6');
    context.repository.findByIdempotency.mockResolvedValue({
      ...(context.created[0] as object),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await expect(
      context.service.create(
        { ...dto, customer: { ...dto.customer, name: 'Other' } },
        'idempotency-key-6',
      ),
    ).rejects.toBeInstanceOf(ApplicationException);
  });
  it('does not accept frontend price or total fields as calculation inputs', async () => {
    const { service, created } = setup();
    await service.create(
      {
        ...dto,
        total: 1,
        items: [{ ...dto.items[0]!, price: 1 }],
      } as typeof dto,
      'idempotency-key-7',
    );
    expect((created[0]!.pricing as { grandTotal: number }).grandTotal).toBe(
      2050,
    );
  });
  it('scopes order detail by both token hash and order number', async () => {
    const { service, repository } = setup();
    repository.findAuthorized.mockResolvedValue(null);
    await expect(
      service.detail('ORD-20260810-ABCDEF', 'b'.repeat(43)),
    ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
    expect(repository.findAuthorized).toHaveBeenCalledWith(
      'ORD-20260810-ABCDEF',
      `hash:${'b'.repeat(43)}`,
    );
  });
  it('passes status and pagination only through the validated query contract', async () => {
    const { service, repository } = setup();
    const result = await service.list('c'.repeat(43), {
      page: 2,
      limit: 5,
      sort: 'newest',
    } as never);
    expect(repository.list).toHaveBeenCalledWith(
      `hash:${'c'.repeat(43)}`,
      expect.objectContaining({ page: 2, limit: 5 }),
    );
    expect(result.meta.page).toBe(2);
  });
});
