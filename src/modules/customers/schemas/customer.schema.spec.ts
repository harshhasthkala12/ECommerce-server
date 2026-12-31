import { CustomerSchema } from './customer.schema';

describe('CustomerSchema', () => {
  it('keeps identity, order references, and review references', () => {
    expect(Object.keys(CustomerSchema.paths).sort()).toEqual(
      [
        '_id',
        'createdAt',
        'firebaseUid',
        'name',
        'orders',
        'phone',
        'reviews',
        'updatedAt',
      ].sort(),
    );
    expect(CustomerSchema.path('orders').options.ref).toBe('Order');
    expect(CustomerSchema.path('reviews').options.ref).toBe('Review');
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
