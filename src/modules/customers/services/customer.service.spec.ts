import { Types } from 'mongoose';
import { CustomerService } from './customer.service';

function setup() {
  const customer = {
    _id: new Types.ObjectId(),
    firebaseUid: 'firebase-uid',
    name: 'Customer',
    phone: '+919876543210',
    orders: [new Types.ObjectId()],
  };
  const customers = {
    findById: jest.fn().mockResolvedValue(customer),
    updateName: jest
      .fn()
      .mockImplementation((_id: string, name: string) =>
        Promise.resolve({ ...customer, name }),
      ),
    addOrder: jest.fn().mockResolvedValue(undefined),
  };
  const order = {
    _id: customer.orders[0],
    orderNumber: 'ORD-20260821-ABCDEF123456',
    status: 'pending',
    timeline: [],
    items: [],
    pricing: {},
    shipping: {},
    billing: {},
    payment: { method: 'cod', status: 'pending' },
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const query = {
    sort: jest.fn(),
    lean: jest.fn(),
    exec: jest.fn().mockResolvedValue([order]),
  };
  query.sort.mockReturnValue(query);
  query.lean.mockReturnValue(query);
  const orders = { find: jest.fn().mockReturnValue(query) };
  return {
    customer,
    customers,
    orders,
    service: new CustomerService(customers as never, orders as never),
  };
}

describe('CustomerService', () => {
  it('returns and updates only name and Firebase phone', async () => {
    const context = setup();
    await expect(
      context.service.getMe(context.customer._id.toString()),
    ).resolves.toEqual({ name: 'Customer', phone: '+919876543210' });
    await expect(
      context.service.updateMe(context.customer._id.toString(), {
        name: 'Asha',
      }),
    ).resolves.toEqual({ name: 'Asha', phone: '+919876543210' });
  });

  it('returns referenced orders newest first through the Order mapper', async () => {
    const context = setup();
    const result = await context.service.listOrders(
      context.customer._id.toString(),
    );
    expect(context.orders.find).toHaveBeenCalledWith({
      _id: { $in: context.customer.orders },
    });
    expect(result[0]).toMatchObject({
      orderNumber: 'ORD-20260821-ABCDEF123456',
    });
  });
});
