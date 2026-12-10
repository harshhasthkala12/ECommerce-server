import { Types } from 'mongoose';
import { OrderMapper } from './order.mapper';
import { Order } from '../schemas/order.schema';
import {
  LegacyOrderItem,
  LegacyVariantOrderItem,
} from '../interfaces/order.interface';

describe('OrderMapper historical compatibility', () => {
  it('maps the retired PhonePe method to public UPI without exposing internals', () => {
    const result = OrderMapper.toResponse({
      items: [],
      pricing: { grandTotal: 639 },
      payment: { method: 'phonepe', status: 'paid' },
    } as unknown as Order);
    expect(result.payment).toEqual({
      method: 'upi',
      status: 'paid',
      onlineAmount: 639,
      codAmount: 0,
    });
  });
  it('reads historical ID snapshots without a catalog lookup or migration', () => {
    const item: LegacyVariantOrderItem = {
      variantSnapshot: {
        variantId: new Types.ObjectId(),
        name: 'Captured',
        price: 34900,
        attributes: {},
      },
      quantity: 1,
      subtotal: 34900,
      customization: { text: 'Original' },
    };
    const order = {
      items: [item],
      payment: { method: 'cod', status: 'pending' },
    } as Order;
    expect(OrderMapper.toResponse(order).items).toMatchObject([
      {
        ...item,
        variantSnapshot: {
          ...item.variantSnapshot,
          variantId: item.variantSnapshot.variantId.toString(),
        },
      },
    ]);
  });
  it('returns an unchanged legacy snapshot without catalog data or secret fields', () => {
    const item: LegacyOrderItem = {
      productId: new Types.ObjectId(),
      name: 'Original Product',
      slug: 'original',
      quantity: 2,
      unitPrice: 59900,
      subtotal: 119800,
      customization: {
        text: '  Original  ',
        images: ['https://example.com/one.jpg', 'https://example.com/two.jpg'],
      },
    };
    const order = {
      items: [item],
      payment: { method: 'cod', status: 'pending', transactionId: 'private' },
      customer: { customerName: 'Private' },
      metadata: { private: true },
      accessTokenHash: 'secret-hash',
      idempotencyKeyHash: 'key-hash',
      requestFingerprint: 'fingerprint',
      orderNumber: 'ORD-original',
      status: 'pending',
      pricing: { grandTotal: 119800 },
    } as unknown as Order;
    const result = OrderMapper.toResponse(order);
    expect(result.items).toMatchObject([
      {
        productId: item.productId.toString(),
        name: item.name,
        quantity: 2,
        unitPrice: 59900,
        subtotal: 119800,
        customization: item.customization,
      },
    ]);
    expect(result.items as unknown[]).toHaveLength(1);
    expect((result.items as unknown[])[0]).not.toHaveProperty(
      'variantSnapshot',
    );
    for (const field of [
      'customer',
      'metadata',
      'accessTokenHash',
      'idempotencyKeyHash',
      'requestFingerprint',
      '_id',
    ])
      expect(result).not.toHaveProperty(field);
    expect(result.payment).not.toHaveProperty('transactionId');
  });
});
