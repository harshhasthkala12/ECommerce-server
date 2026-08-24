import { Types } from 'mongoose';
import { AuthenticatedCustomerService } from './authenticated-customer.service';

describe('AuthenticatedCustomerService', () => {
  it('atomically creates a minimal customer on first authentication', async () => {
    const customer = {
      _id: new Types.ObjectId(),
      firebaseUid: 'uid-1',
      phone: '+919876543210',
      name: 'Customer',
    };
    const query = { exec: jest.fn().mockResolvedValue(customer) };
    const model = { findOneAndUpdate: jest.fn().mockReturnValue(query) };
    const service = new AuthenticatedCustomerService(model as never);

    await expect(
      service.findOrCreate({
        firebaseUid: customer.firebaseUid,
        phone: customer.phone,
        name: customer.name,
      }),
    ).resolves.toEqual({
      customerId: customer._id.toString(),
      firebaseUid: customer.firebaseUid,
      phone: customer.phone,
      name: customer.name,
    });
    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      { firebaseUid: customer.firebaseUid },
      expect.objectContaining({
        // Jest asymmetric matchers are intentionally `any` typed.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        $setOnInsert: expect.objectContaining({ orders: [] }),
      }),
      expect.objectContaining({ upsert: true, new: true }),
    );
  });
});
