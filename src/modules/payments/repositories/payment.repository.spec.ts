import { Types } from 'mongoose';
import { PaymentAttemptState } from '../enums/payment-attempt-state.enum';
import { PaymentRepository } from './payment.repository';
import { WebhookEventRepository } from './webhook-event.repository';

function setup() {
  const query = {
    select: jest.fn(),
    sort: jest.fn(),
    lean: jest.fn(),
    limit: jest.fn(),
    exec: jest.fn(),
  };
  for (const method of [query.select, query.sort, query.lean, query.limit])
    method.mockReturnValue(query);
  const model = {
    create: jest.fn(),
    findOne: jest.fn().mockReturnValue(query),
    find: jest.fn().mockReturnValue(query),
    updateOne: jest.fn().mockReturnValue(query),
  };
  return {
    model,
    query,
    payments: new PaymentRepository(model as never),
    events: new WebhookEventRepository(model as never),
  };
}

describe('Payment persistence concurrency boundaries', () => {
  it('returns conditional update results so the caller can detect a losing reconciliation', async () => {
    const { payments, model, query } = setup();
    const id = new Types.ObjectId();
    query.exec.mockResolvedValue({ matchedCount: 0, modifiedCount: 0 });
    await expect(
      payments.updateIfState(id, PaymentAttemptState.PENDING, {
        state: PaymentAttemptState.COMPLETED,
      }),
    ).resolves.toMatchObject({ modifiedCount: 0 });
    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: id, state: 'PENDING' },
      { $set: { state: 'COMPLETED' }, $unset: { tokenUrl: 1 } },
      { runValidators: true },
    );
  });
  it('loads a retry URL only for the same order and an unexpired pending attempt', async () => {
    const { payments, model, query } = setup();
    const orderId = new Types.ObjectId();
    const now = new Date();
    query.exec.mockResolvedValue(null);
    await payments.findPendingUnexpired(orderId, now);
    expect(model.findOne).toHaveBeenCalledWith({
      orderId,
      state: 'PENDING',
      expireAt: { $gt: now },
    });
    expect(query.select).toHaveBeenCalledWith('+tokenUrl');
    query.select.mockClear();
    await payments.findByMerchantOrderId('ORD-20260918-A1B2C3D4E5F6-1');
    expect(query.select).not.toHaveBeenCalled();
  });
  it('preserves database duplicate errors for service-level collision handling', async () => {
    const { payments, events, model } = setup();
    const duplicate = Object.assign(new Error('duplicate'), { code: 11000 });
    model.create.mockRejectedValue(duplicate);
    await expect(
      payments.create({
        orderId: new Types.ObjectId(),
        orderNumber: 'ORD-20260918-A1B2C3D4E5F6',
        merchantOrderId: 'ORD-20260918-A1B2C3D4E5F6-1',
        attempt: 1,
        amount: 100,
        currency: 'INR',
      }),
    ).rejects.toBe(duplicate);
    await expect(events.create({} as never)).rejects.toBe(duplicate);
  });
  it('does not overwrite successful webhook processing with a stale failure', async () => {
    const { events, model, query } = setup();
    const id = new Types.ObjectId();
    query.exec.mockResolvedValue({ modifiedCount: 0 });
    await events.recordProcessingError(id, 'PAYMENT_PROVIDER_TIMEOUT');
    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: id, processed: false },
      { $set: { processingError: 'PAYMENT_PROVIDER_TIMEOUT' } },
    );
  });
  it('bounds and orders recovery reads and explicitly selects hidden event payloads', async () => {
    const { payments, events, query, model } = setup();
    const before = new Date();
    query.exec.mockResolvedValue([]);
    await payments.findPendingBefore(before, 50);
    expect(model.find).toHaveBeenCalledWith({
      state: 'PENDING',
      createdAt: { $lte: before },
    });
    expect(query.limit).toHaveBeenCalledWith(50);
    expect(query.sort).toHaveBeenCalledWith({ createdAt: 1 });
    await events.findUnprocessedBefore(before, 10);
    expect(model.find).toHaveBeenCalledWith({
      processed: false,
      receivedAt: { $lte: before },
    });
    expect(query.select).toHaveBeenCalledWith('+payload');
    expect(query.limit).toHaveBeenCalledWith(10);
  });
});
