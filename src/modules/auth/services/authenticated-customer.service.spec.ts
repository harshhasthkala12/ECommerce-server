import { Types } from 'mongoose';
import { AuthenticatedCustomerService } from './authenticated-customer.service';

describe('AuthenticatedCustomerService', () => {
  const identity = {
    firebaseUid: 'uid-1',
    phone: '+919876543210',
    name: 'Customer',
  };

  it('claims guest orders after resolving an existing customer', async () => {
    const customer = {
      _id: new Types.ObjectId(),
      ...identity,
    };
    const model = { findOne: jest.fn().mockResolvedValue(customer) };
    const orderClaims = {
      claimGuestOrders: jest.fn().mockResolvedValue(2),
    };
    const service = new AuthenticatedCustomerService(
      model as never,
      orderClaims as never,
    );

    await expect(service.findOrCreate(identity)).resolves.toEqual({
      customerId: customer._id.toString(),
      ...identity,
    });
    expect(model.findOne).toHaveBeenCalledWith({
      firebaseUid: identity.firebaseUid,
    });
    expect(orderClaims.claimGuestOrders).toHaveBeenCalledWith({
      _id: customer._id,
      phone: identity.phone,
    });
  });

  it('creates a new customer and then claims orders for the verified phone', async () => {
    const customer = {
      _id: new Types.ObjectId(),
      ...identity,
    };
    const model = {
      findOne: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null),
      create: jest.fn().mockResolvedValue(customer),
    };
    const orderClaims = {
      claimGuestOrders: jest.fn().mockResolvedValue(1),
    };
    const service = new AuthenticatedCustomerService(
      model as never,
      orderClaims as never,
    );

    await expect(service.findOrCreate(identity)).resolves.toMatchObject({
      customerId: customer._id.toString(),
    });
    expect(model.findOne).toHaveBeenNthCalledWith(2, {
      phone: identity.phone,
    });
    expect(model.create).toHaveBeenCalledWith({
      firebaseUid: identity.firebaseUid,
      name: identity.name,
      phone: identity.phone,
      orders: [],
    });
    expect(orderClaims.claimGuestOrders).toHaveBeenCalledWith({
      _id: customer._id,
      phone: identity.phone,
    });
  });
});
