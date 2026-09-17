import { OrderRepository } from './order.repository';
import { OrderQueryDto, OrderSort } from '../dto/order-query.dto';
import { OrderStatus } from '../enums/order-status.enum';

function setup() {
  const query = {
    select: jest.fn(),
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
  ])
    method.mockReturnValue(query);
  const model = {
    findOne: jest.fn().mockReturnValue(query),
    find: jest.fn().mockReturnValue(query),
    countDocuments: jest
      .fn()
      .mockReturnValue({ exec: jest.fn().mockResolvedValue(1) }),
    create: jest.fn(),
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
});
