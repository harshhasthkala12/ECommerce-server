import { CustomerStatus } from '../enums/customer-status.enum';
import { CustomerSchema } from './customer.schema';

describe('CustomerSchema', () => {
  it('uses the strongly typed status values and hides deletedAt', () => {
    expect(CustomerSchema.path('status').options.enum).toEqual(
      Object.values(CustomerStatus),
    );
    expect(CustomerSchema.path('deletedAt').options.select).toBe(false);
  });

  it('defines Firebase UID as unique and sparse so missing identities can coexist', () => {
    expect(CustomerSchema.indexes()).toEqual(
      expect.arrayContaining([
        [
          { firebaseUid: 1 },
          expect.objectContaining({ unique: true, sparse: true }),
        ],
      ]),
    );
  });

  it('defines only the intended customer lookup and listing indexes', () => {
    expect(CustomerSchema.indexes()).toEqual(
      expect.arrayContaining([
        [{ email: 1 }, expect.objectContaining({ sparse: true })],
        [{ phone: 1 }, expect.objectContaining({ sparse: true })],
        [{ status: 1, createdAt: -1 }, expect.any(Object)],
      ]),
    );
  });
});
