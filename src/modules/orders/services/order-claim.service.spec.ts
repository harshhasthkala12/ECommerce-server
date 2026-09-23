import { Types } from 'mongoose';
import { OrderClaimService } from './order-claim.service';

function fixture() {
  const customerId = new Types.ObjectId();
  const orderIds = [new Types.ObjectId(), new Types.ObjectId()];
  let committed = false;
  let rolledBack = false;

  const session = {
    withTransaction: jest.fn(async (work: () => Promise<void>) => {
      try {
        await work();
        committed = true;
      } catch (error) {
        rolledBack = true;
        throw error;
      }
    }),
    endSession: jest.fn().mockResolvedValue(undefined),
  };
  const connection = { startSession: jest.fn().mockResolvedValue(session) };
  const orders = {
    findClaimableGuestOrderIds: jest.fn().mockResolvedValue(orderIds),
    claimGuestOrders: jest.fn().mockResolvedValue(orderIds.length),
  };
  const customers = { addOrders: jest.fn().mockResolvedValue(undefined) };
  const service = new OrderClaimService(
    connection as never,
    orders as never,
    customers as never,
  );

  return {
    customerId,
    orderIds,
    session,
    connection,
    orders,
    customers,
    service,
    committed: () => committed,
    rolledBack: () => rolledBack,
  };
}

describe('OrderClaimService', () => {
  it('claims multiple guest orders and updates both sides in one transaction', async () => {
    const context = fixture();

    await expect(
      context.service.claimGuestOrders({
        _id: context.customerId,
        phone: '+919876543210',
      }),
    ).resolves.toBe(2);

    expect(context.orders.findClaimableGuestOrderIds).toHaveBeenCalledWith(
      '+919876543210',
      context.session,
    );
    expect(context.orders.claimGuestOrders).toHaveBeenCalledWith(
      '+919876543210',
      context.customerId,
      context.orderIds,
      context.session,
    );
    expect(context.customers.addOrders).toHaveBeenCalledWith(
      context.customerId,
      context.orderIds,
      context.session,
    );
    expect(context.committed()).toBe(true);
    expect(context.session.endSession).toHaveBeenCalledTimes(1);
  });

  it('does nothing when no claimable orders remain, making repeated login idempotent', async () => {
    const context = fixture();
    context.orders.findClaimableGuestOrderIds
      .mockResolvedValueOnce(context.orderIds)
      .mockResolvedValueOnce([]);

    await expect(
      context.service.claimGuestOrders({
        _id: context.customerId,
        phone: '+919876543210',
      }),
    ).resolves.toBe(2);

    await expect(
      context.service.claimGuestOrders({
        _id: context.customerId,
        phone: '+919876543210',
      }),
    ).resolves.toBe(0);

    expect(context.orders.claimGuestOrders).toHaveBeenCalledTimes(1);
    expect(context.customers.addOrders).toHaveBeenCalledTimes(1);
    expect(context.committed()).toBe(true);
  });

  it('does not claim orders already owned by another customer', async () => {
    const context = fixture();
    // The repository query is responsible for applying customerId $exists:false;
    // an already-owned order therefore never reaches the claim mutation.
    context.orders.findClaimableGuestOrderIds.mockResolvedValue([]);

    await expect(
      context.service.claimGuestOrders({
        _id: context.customerId,
        phone: '+919876543210',
      }),
    ).resolves.toBe(0);

    expect(context.orders.claimGuestOrders).not.toHaveBeenCalled();
    expect(context.customers.addOrders).not.toHaveBeenCalled();
  });

  it('rolls back and does not block login when the transaction fails', async () => {
    const context = fixture();
    context.customers.addOrders.mockRejectedValue(
      new Error('customer update failed'),
    );

    await expect(
      context.service.claimGuestOrders({
        _id: context.customerId,
        phone: '+919876543210',
      }),
    ).resolves.toBe(0);

    expect(context.rolledBack()).toBe(true);
    expect(context.committed()).toBe(false);
    expect(context.orders.claimGuestOrders).toHaveBeenCalled();
    expect(context.customers.addOrders).toHaveBeenCalled();
    expect(context.session.endSession).toHaveBeenCalledTimes(1);
  });

  it('skips invalid customer input without opening a transaction', async () => {
    const context = fixture();

    await expect(
      context.service.claimGuestOrders({
        _id: undefined as never,
        phone: '',
      }),
    ).resolves.toBe(0);

    expect(context.connection.startSession).not.toHaveBeenCalled();
  });
});
