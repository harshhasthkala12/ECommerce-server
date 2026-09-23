import { OrderRepository } from './order.repository';
import { OrderQueryDto, OrderSort } from '../dto/order-query.dto';
import { OrderStatus } from '../enums/order-status.enum';
import { Types } from 'mongoose';

function setup() {
  const query = {
    select: jest.fn(),
    session: jest.fn(),
    lean: jest.fn(),
    sort: jest.fn(),
    skip: jest.fn(),
    limit: jest.fn(),
    exec: jest.fn().mockResolvedValue([]),
  };
  for (const method of [
    query.select,
    query.lean,
    query.sort,
    query.skip,
    query.limit,
    query.session,
  ])
    method.mockReturnValue(query);
  const model = {
    findOne: jest.fn().mockReturnValue(query),
    find: jest.fn().mockReturnValue(query),
    countDocuments: jest
      .fn()
      .mockReturnValue({ exec: jest.fn().mockResolvedValue(1) }),
    create: jest.fn(),
    updateMany: jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue({ modifiedCount: 0 }),
    }),
  };
  return { repository: new OrderRepository(model as never), model, query };
}
describe('OrderRepository preserved access and idempotency', () => {
  it('looks up replay using both hashes and explicitly selects hidden fields', async () => {
    const { repository, model, query } = setup();
    await repository.findByIdempotency('scope-hash', 'key-hash');
    expect(model.findOne).toHaveBeenCalledWith({
      accessTokenHash: 'scope-hash',
      idempotencyKeyHash: 'key-hash',
    });
    expect(query.select).toHaveBeenCalledWith(
      '+accessTokenHash +idempotencyKeyHash +requestFingerprint',
    );
    expect(query.lean).toHaveBeenCalled();
  });
  it('authorizes detail in one scoped query', async () => {
    const { repository, model } = setup();
    await repository.findAuthorized('ORD-number', 'scope-hash');
    expect(model.findOne).toHaveBeenCalledWith({
      orderNumber: 'ORD-number',
      accessTokenHash: 'scope-hash',
    });
  });
  it('keeps list/count filter scoped and pagination bounded', async () => {
    const { repository, model, query } = setup();
    await repository.list(
      'scope-hash',
      Object.assign(new OrderQueryDto(), {
        page: 2,
        limit: 5,
        status: OrderStatus.PENDING,
        sort: OrderSort.OLDEST,
      }),
    );
    expect(model.find).toHaveBeenCalledWith({
      accessTokenHash: 'scope-hash',
      status: 'pending',
    });
    expect(model.countDocuments).toHaveBeenCalledWith({
      accessTokenHash: 'scope-hash',
      status: 'pending',
    });
    expect(query.sort).toHaveBeenCalledWith({ createdAt: 1 });
    expect(query.skip).toHaveBeenCalledWith(5);
    expect(query.limit).toHaveBeenCalledWith(5);
  });

  it('finds only unowned guest orders for the exact verified phone', async () => {
    const { repository, model, query } = setup();
    const session = {} as never;

    await repository.findClaimableGuestOrderIds('+919876543210', session);

    expect(model.find).toHaveBeenCalledWith({
      'customer.guestPhone': '+919876543210',
      'customer.customerId': { $exists: false },
    });
    expect(query.select).toHaveBeenCalledWith('_id');
    expect(query.session).toHaveBeenCalledWith(session);
  });

  it('sets only customer ownership while preserving the guest snapshot', async () => {
    const { repository, model } = setup();
    const session = {} as never;
    const customerId = new Types.ObjectId();
    const orderIds = [new Types.ObjectId()];

    await repository.claimGuestOrders(
      '+919876543210',
      customerId,
      orderIds,
      session,
    );

    expect(model.updateMany).toHaveBeenCalledWith(
      {
        _id: { $in: orderIds },
        'customer.guestPhone': '+919876543210',
        'customer.customerId': { $exists: false },
      },
      { $set: { 'customer.customerId': customerId } },
      { session, runValidators: true },
    );
  });
});
