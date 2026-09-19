import { Types } from 'mongoose';
import { WebhookEventRepository } from './webhook-event.repository';

describe('Durable webhook processing queries', () => {
  function setup() {
    const query = {
      select: jest.fn(),
      lean: jest.fn(),
      exec: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    };
    query.select.mockReturnValue(query);
    query.lean.mockReturnValue(query);
    const model = {
      updateOne: jest.fn().mockReturnValue(query),
      findOne: jest.fn().mockReturnValue(query),
    };
    return { repo: new WebhookEventRepository(model as never), model, query };
  }
  it('atomically acquires only an unprocessed absent/expired lease', async () => {
    const { repo, model } = setup();
    const id = new Types.ObjectId();
    const now = new Date();
    const until = new Date(now.getTime() + 120000);
    await repo.claimProcessing(id, 'owner', now, until);
    expect(model.updateOne).toHaveBeenCalledWith(
      {
        _id: id,
        processed: false,
        $or: [
          { processingLeaseUntil: { $exists: false } },
          { processingLeaseUntil: { $lte: now } },
        ],
      },
      { $set: { processingOwner: 'owner', processingLeaseUntil: until } },
    );
  });
  it('requires the owner when acknowledging and clears lease/error fields', async () => {
    const { repo, model } = setup();
    const id = new Types.ObjectId();
    await repo.markProcessed(id, 'owner');
    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: id, processed: false, processingOwner: 'owner' },
      {
        $set: { processed: true },
        $unset: {
          processingError: 1,
          processingOwner: 1,
          processingLeaseUntil: 1,
        },
      },
    );
  });
  it('releases only its own lease on retryable processing error', async () => {
    const { repo, model } = setup();
    const id = new Types.ObjectId();
    await repo.recordProcessingError(id, 'SAFE_CODE', 'owner');
    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: id, processed: false, processingOwner: 'owner' },
      {
        $set: { processingError: 'SAFE_CODE' },
        $unset: { processingOwner: 1, processingLeaseUntil: 1 },
      },
    );
  });
  it('explicitly retrieves the hidden payload only for internal receipt recovery', async () => {
    const { repo, model, query } = setup();
    await repo.findByDedupeKey('hash');
    expect(model.findOne).toHaveBeenCalledWith({ dedupeKey: 'hash' });
    expect(query.select).toHaveBeenCalledWith('+payload');
  });
});
