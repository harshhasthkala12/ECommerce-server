import { OrderSchema } from './order.schema';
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
});
