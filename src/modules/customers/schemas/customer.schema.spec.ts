import { CustomerSchema } from './customer.schema';

describe('CustomerSchema', () => {
  it('contains only minimal identity and order-reference fields', () => {
    expect(Object.keys(CustomerSchema.paths).sort()).toEqual(
      [
        '_id',
        'createdAt',
        'firebaseUid',
        'name',
        'orders',
        'phone',
        'updatedAt',
      ].sort(),
    );
    expect(CustomerSchema.path('orders').options.ref).toBe('Order');
  });

  it('uniquely indexes Firebase UID and phone', () => {
    expect(CustomerSchema.indexes()).toEqual(
      expect.arrayContaining([
        [{ firebaseUid: 1 }, expect.objectContaining({ unique: true })],
        [{ phone: 1 }, expect.objectContaining({ unique: true })],
      ]),
    );
  });
});
