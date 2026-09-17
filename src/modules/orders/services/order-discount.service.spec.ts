import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { OrderDiscountService } from './order-discount.service';
import { OrderItem } from '../interfaces/order.interface';

function items(price = 699): OrderItem[] {
  return [
    {
      variantSnapshot: {
        sku: 'HHK-267-001',
        name: 'Gift',
        price,
        attributes: {},
      },
      quantity: 1,
      subtotal: price,
      customization: { text: 'John' },
    },
  ];
}
function setup(overrides: Record<string, unknown> = {}) {
  const record = {
    discountId: 'DISC-0001',
    title: 'TEAMHHK3176',
    discountMode: 'FLAT',
    discountType: 'PERCENTAGE',
    value: 50,
    status: 'ACTIVE',
    startAt: new Date(Date.now() - 60000),
    endAt: new Date(Date.now() + 60000),
    ...overrides,
  };
  const findOne = jest.fn((filter: { title: string }) =>
    Promise.resolve(filter.title === record.title ? record : null),
  );
  const collection = jest.fn().mockReturnValue({ findOne });
  const config = new ConfigService({
    orderAccessSecret: 'discount-test-secret-not-for-production-123456789',
  });
  const service = new OrderDiscountService({ collection } as never, config);
  return { service, record, collection, findOne, config };
}
describe('Authoritative checkout discount quotes', () => {
  it.each([
    ['AMOUNT', 200, 137, 800, 137],
    ['PERCENTAGE', 50, 27, 1000, 270],
  ] as const)(
    'UPTO %s applies one selected value exactly',
    async (discountType, value, selection, subtotal, expected) => {
      const { service } = setup({ discountMode: 'UPTO', discountType, value });
      const selector = service as unknown as { stableRandom: () => number };
      const random = jest
        .spyOn(selector, 'stableRandom')
        .mockReturnValue(selection);
      try {
        const quote = await service.quote(
          'TEAMHHK3176',
          randomUUID(),
          items(subtotal),
        );
        expect(quote.pricing.discount).toBe(expected);
        expect(
          await service.resolve(
            'TEAMHHK3176',
            quote.discountQuote,
            items(subtotal),
          ),
        ).toEqual(quote);
      } finally {
        random.mockRestore();
      }
    },
  );
  it('uses exact binary lookup and exposes only the five snapshot fields', async () => {
    const { service, collection, findOne } = setup({
      internalNotes: 'private',
    });
    const quote = await service.quote('TEAMHHK3176', randomUUID(), items());
    expect(collection).toHaveBeenCalledWith('discounts');
    expect(findOne).toHaveBeenCalledWith(
      { title: 'TEAMHHK3176' },
      expect.objectContaining({ collation: { locale: 'simple' } }),
    );
    expect(quote.pricing).toEqual({
      currency: 'INR',
      subtotal: 699,
      shippingFee: 40,
      discount: 349,
      grandTotal: 390,
    });
    expect(Object.keys(quote.appliedDiscount).sort()).toEqual([
      'discountId',
      'discountMode',
      'discountType',
      'title',
      'value',
    ]);
    await expect(
      service.quote('teamhhk3176', randomUUID(), items()),
    ).rejects.toMatchObject({ response: { message: 'Invalid discount code' } });
    await expect(
      service.quote(' TEAMHHK3176 ', randomUUID(), items()),
    ).rejects.toMatchObject({ response: { message: 'Invalid discount code' } });
  });
  it.each([
    ['STOPPED', 'This discount code is inactive'],
    ['EXPIRED', 'This discount has expired'],
    ['SCHEDULED', 'This discount is not active yet'],
    ['UNKNOWN', 'This discount is unavailable'],
  ])('rejects %s with a clear message', async (status, message) => {
    await expect(
      setup({ status }).service.quote('TEAMHHK3176', randomUUID(), items()),
    ).rejects.toMatchObject({ response: { message } });
  });
  it.each([
    { startAt: new Date(Date.now() + 60000) },
    { endAt: new Date(Date.now() - 60000) },
    { startAt: null },
    { endAt: null },
    { endAt: 'bad date' },
    { startAt: undefined },
  ])('rejects invalid/outside date windows %j', async (overrides) => {
    await expect(
      setup(overrides).service.quote('TEAMHHK3176', randomUUID(), items()),
    ).rejects.toMatchObject({
      response: { message: 'This discount is unavailable' },
    });
  });
  it('includes exact date boundaries', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-17T12:00:00Z'));
    try {
      const now = new Date();
      await expect(
        setup({ startAt: now, endAt: now }).service.quote(
          'TEAMHHK3176',
          randomUUID(),
          items(),
        ),
      ).resolves.toHaveProperty('discountQuote');
    } finally {
      jest.useRealTimers();
    }
  });
  it.each([
    { value: -1 },
    { value: 1.5 },
    { value: 101 },
    { value: NaN },
    { discountMode: 'OTHER' },
    { discountType: 'OTHER' },
  ])('rejects invalid discount definitions %j', async (overrides) => {
    await expect(
      setup(overrides).service.quote('TEAMHHK3176', randomUUID(), items()),
    ).rejects.toMatchObject({
      response: { message: 'This discount is unavailable' },
    });
  });
  it('supports FLAT AMOUNT and caps discounts at merchandise subtotal', async () => {
    const { service } = setup({ discountType: 'AMOUNT', value: 100 });
    expect(
      (await service.quote('TEAMHHK3176', randomUUID(), items(800))).pricing,
    ).toMatchObject({ discount: 100, grandTotal: 740 });
    expect(
      (
        await setup({ discountType: 'AMOUNT', value: 1000 }).service.quote(
          'TEAMHHK3176',
          randomUUID(),
          items(800),
        )
      ).pricing,
    ).toMatchObject({ discount: 800, grandTotal: 40 });
  });
  it('supports FLAT PERCENTAGE and computes shipping before discount', async () => {
    const { service } = setup();
    expect(
      (await service.quote('TEAMHHK3176', randomUUID(), items(800))).pricing,
    ).toMatchObject({ discount: 400, shippingFee: 40, grandTotal: 440 });
    expect(
      (await service.quote('TEAMHHK3176', randomUUID(), items(999))).pricing,
    ).toMatchObject({ discount: 499, shippingFee: 0, grandTotal: 500 });
  });
  it.each(['AMOUNT', 'PERCENTAGE'])(
    'locks UPTO %s across repeats, submission and new server instances',
    async (discountType) => {
      const { service, record, config } = setup({
        discountMode: 'UPTO',
        discountType,
        value: discountType === 'AMOUNT' ? 200 : 50,
      });
      const session = randomUUID();
      const quote = await service.quote(record.title, session, items(1000));
      expect(quote.pricing.discount).toBeGreaterThanOrEqual(0);
      expect(quote.pricing.discount).toBeLessThanOrEqual(
        discountType === 'AMOUNT' ? 200 : 500,
      );
      if (discountType === 'PERCENTAGE')
        expect(quote.pricing.discount % 10).toBe(0);
      for (let retry = 0; retry < 5; retry++)
        expect(await service.quote(record.title, session, items(1000))).toEqual(
          quote,
        );
      expect(
        await service.resolve(record.title, quote.discountQuote, items(1000)),
      ).toEqual(quote);
      const replica = new OrderDiscountService(
        {
          collection: () => ({ findOne: () => Promise.resolve(record) }),
        } as never,
        config,
      );
      expect(await replica.quote(record.title, session, items(1000))).toEqual(
        quote,
      );
    },
  );
  it('rejects forged quotes, changed code, quantity, price and definitions', async () => {
    const { service, record } = setup();
    const quote = await service.quote(record.title, randomUUID(), items());
    const forged =
      quote.discountQuote.slice(0, -1) +
      (quote.discountQuote.endsWith('A') ? 'B' : 'A');
    await expect(
      service.resolve(record.title, forged, items()),
    ).rejects.toMatchObject({ errorCode: 'DISCOUNT_QUOTE_INVALID' });
    await expect(
      service.resolve(record.title, quote.discountQuote, items(700)),
    ).rejects.toMatchObject({ errorCode: 'DISCOUNT_QUOTE_INVALID' });
    await expect(
      service.resolve(record.title, quote.discountQuote, [
        { ...items()[0]!, quantity: 2 },
      ]),
    ).rejects.toMatchObject({ errorCode: 'DISCOUNT_QUOTE_INVALID' });
    await expect(
      service.resolve('OTHER', quote.discountQuote, items()),
    ).rejects.toMatchObject({ errorCode: 'DISCOUNT_NOT_FOUND' });
    record.value = 40;
    await expect(
      service.resolve(record.title, quote.discountQuote, items()),
    ).rejects.toMatchObject({ errorCode: 'DISCOUNT_QUOTE_INVALID' });
  });
  it('rechecks status at submission and requires a complete quote/code pair', async () => {
    const { service, record } = setup();
    const quote = await service.quote(record.title, randomUUID(), items());
    record.status = 'STOPPED';
    await expect(
      service.resolve(record.title, quote.discountQuote, items()),
    ).rejects.toMatchObject({ errorCode: 'DISCOUNT_STOPPED' });
    await expect(
      service.resolve(record.title, undefined, items()),
    ).rejects.toMatchObject({ errorCode: 'DISCOUNT_QUOTE_REQUIRED' });
    await expect(
      service.resolve(undefined, quote.discountQuote, items()),
    ).rejects.toMatchObject({ errorCode: 'DISCOUNT_QUOTE_REQUIRED' });
    expect(
      await service.resolve(undefined, undefined, items()),
    ).toBeUndefined();
  });
  it('does not bind customization or order of lines into merchandise pricing', async () => {
    const { service } = setup();
    const lines = [
      ...items(349),
      { ...items(599)[0]!, customization: { text: 'Rahul' } },
    ];
    const quote = await service.quote('TEAMHHK3176', randomUUID(), lines);
    expect(
      await service.resolve(
        'TEAMHHK3176',
        quote.discountQuote,
        [...lines].reverse().map((item) => ({
          ...item,
          customization: { image: 'https://example.com/uploaded.png' },
        })),
      ),
    ).toEqual(quote);
  });
});
