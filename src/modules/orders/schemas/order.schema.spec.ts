import { OrderSchema } from './order.schema';
import { PaymentMethod, PaymentStatus } from '../enums/order-status.enum';
describe('OrderSchema', () => {
  it('has unique customer-facing and idempotency indexes', () => {
    const indexes = OrderSchema.indexes();
    expect(indexes).toEqual(
      expect.arrayContaining([
        [{ orderNumber: 1 }, expect.objectContaining({ unique: true })],
        [
          { accessTokenHash: 1, idempotencyKeyHash: 1 },
          expect.objectContaining({ unique: true }),
        ],
      ]),
    );
  });
  it('hides all credential and fingerprint fields by default', () => {
    expect(OrderSchema.path('accessTokenHash').options.select).toBe(false);
    expect(OrderSchema.path('idempotencyKeyHash').options.select).toBe(false);
    expect(OrderSchema.path('requestFingerprint').options.select).toBe(false);
  });
  it('stores optional item customization without nested object ids', () => {
    const itemSchema = OrderSchema.path('items').schema;
    const customizationSchema = itemSchema?.path('customization').schema;

    expect(customizationSchema).toBeDefined();
    expect(customizationSchema?.path('text').instance).toBe('String');
    expect(customizationSchema?.path('image').instance).toBe('String');
    expect(customizationSchema?.path('images')).toBeUndefined();
    expect(customizationSchema?.path('spotifyLink').instance).toBe('String');
    expect(customizationSchema?.path('_id')).toBeUndefined();
    expect(itemSchema?.path('customization').options.required).not.toBe(true);
  });
  it('uses the public payment contract and persists precise INR splits', () => {
    expect(Object.values(PaymentMethod)).toEqual(['cod', 'partial_cod', 'upi']);
    expect(Object.values(PaymentStatus)).toEqual([
      'pending',
      'partially_paid',
      'paid',
      'failed',
      'refunded',
    ]);
    expect(OrderSchema.path('payment.onlineAmount')).toBeDefined();
    expect(OrderSchema.path('payment.codAmount')).toBeDefined();
  });
  it('stores only a variant snapshot, quantity, subtotal and per-line customization', () => {
    const itemSchema = OrderSchema.path('items').schema;
    expect(Object.keys(itemSchema?.paths ?? {})).toEqual([
      'variantSnapshot',
      'quantity',
      'subtotal',
      'customization',
    ]);
    const snapshot = itemSchema?.path('variantSnapshot').schema;
    expect(
      Object.keys(snapshot?.paths ?? {}).filter((p) => !p.endsWith('.$*')),
    ).toEqual(['sku', 'name', 'price', 'attributes', 'imageUrl']);
    expect(snapshot?.path('sku').instance).toBe('String');
    expect(snapshot?.path('sku').options.required).toBe(true);
    expect(snapshot?.path('variantId')).toBeUndefined();
    expect(snapshot?.path('_id')).toBeUndefined();
    expect(itemSchema?.path('variantSnapshot').options.required).toBe(true);
  });
});
