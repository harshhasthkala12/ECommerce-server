import { Types } from 'mongoose';
import { PaymentRepository } from './payment.repository';
import { PaymentSchema } from '../schemas/payment.schema';
import { PaymentAttemptState as State } from '../enums/payment-attempt-state.enum';

function setup() {
  const query = {
    select: jest.fn(),
    sort: jest.fn(),
    limit: jest.fn(),
    lean: jest.fn(),
    exec: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
  };
  for (const fn of [query.select, query.sort, query.limit, query.lean])
    fn.mockReturnValue(query);
  const model = {
    find: jest.fn().mockReturnValue(query),
    findOne: jest.fn().mockReturnValue(query),
    updateOne: jest.fn().mockReturnValue(query),
  };
  return { repository: new PaymentRepository(model as never), model, query };
}
describe('PaymentRepository durable recovery predicates', () => {
  it('declares one unresolved reservation per Order as a partial unique index', () => {
    expect(PaymentSchema.indexes()).toContainEqual([
      { orderId: 1 },
      expect.objectContaining({
        name: 'payment_one_active_order_unique',
        unique: true,
        partialFilterExpression: { active: true },
      }),
    ]);
    expect(PaymentSchema.path('active').options.default).toBe(true);
    expect(PaymentSchema.path('orderApplied').options.default).toBe(false);
  });
  it('grants a dispatch only to an undispatched CREATED row', async () => {
    const f = setup();
    const id = new Types.ObjectId();
    const now = new Date();
    await f.repository.claimDispatch(id, now);
    expect(f.model.updateOne).toHaveBeenCalledWith(
      { _id: id, state: State.CREATED, dispatchStartedAt: { $exists: false } },
      { $set: { dispatchStartedAt: now } },
      { runValidators: true },
    );
  });
  it('checkout persistence cannot regress terminal state or replace a known different provider ID', async () => {
    const f = setup();
    const id = new Types.ObjectId();
    const expiry = new Date();
    await f.repository.recordCheckout(
      id,
      'provider-id',
      expiry,
      'https://checkout.example.test/token',
    );
    expect(f.model.updateOne).toHaveBeenCalledWith(
      {
        _id: id,
        state: { $in: [State.CREATED, State.PENDING] },
        $or: [
          { phonepeOrderId: { $exists: false } },
          { phonepeOrderId: 'provider-id' },
        ],
      },
      {
        $set: {
          state: State.PENDING,
          phonepeOrderId: 'provider-id',
          expireAt: expiry,
          tokenUrl: 'https://checkout.example.test/token',
        },
      },
      { runValidators: true },
    );
  });
  it('queries old CREATED/PENDING and every unapplied terminal row in one bounded oldest-first batch', async () => {
    const f = setup();
    const before = new Date();
    await f.repository.findRecoveryCandidates(before, 50);
    expect(f.model.find).toHaveBeenCalledWith({
      $or: [
        {
          state: { $in: [State.CREATED, State.PENDING] },
          createdAt: { $lte: before },
        },
        {
          state: { $in: [State.COMPLETED, State.FAILED, State.EXPIRED] },
          orderApplied: { $ne: true },
        },
      ],
    });
    expect(f.query.sort).toHaveBeenCalledWith({ createdAt: 1, _id: 1 });
    expect(f.query.limit).toHaveBeenCalledWith(50);
  });
  it('acknowledgement only releases terminal rows and deletes the temporary URL in the same write', async () => {
    const f = setup();
    const id = new Types.ObjectId();
    await f.repository.markOrderApplied(id);
    expect(f.model.updateOne).toHaveBeenCalledWith(
      {
        _id: id,
        state: { $in: [State.COMPLETED, State.FAILED, State.EXPIRED] },
        orderApplied: { $ne: true },
      },
      { $set: { orderApplied: true, active: false }, $unset: { tokenUrl: 1 } },
      { runValidators: true },
    );
  });
  it('terminal CAS deletes URL atomically while pending observations retain it', async () => {
    const f = setup();
    const id = new Types.ObjectId();
    for (const state of [State.COMPLETED, State.FAILED, State.EXPIRED]) {
      await f.repository.updateIfState(id, State.PENDING, { state });
      expect(f.model.updateOne).toHaveBeenLastCalledWith(
        { _id: id, state: State.PENDING },
        { $set: { state }, $unset: { tokenUrl: 1 } },
        { runValidators: true },
      );
    }
    await f.repository.updateIfState(id, State.CREATED, {
      state: State.PENDING,
    });
    expect(f.model.updateOne).toHaveBeenLastCalledWith(
      { _id: id, state: State.CREATED },
      { $set: { state: State.PENDING } },
      { runValidators: true },
    );
  });
});
