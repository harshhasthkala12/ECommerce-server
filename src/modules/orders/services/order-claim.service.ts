import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ClientSession, Connection, Types } from 'mongoose';
import { CustomerRepository } from '../../customers/repositories/customer.repository';
import { OrderRepository } from '../repositories/order.repository';

export interface OrderClaimCustomer {
  _id: Types.ObjectId;
  phone: string;
}

@Injectable()
export class OrderClaimService {
  private readonly logger = new Logger(OrderClaimService.name);

  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly orders: OrderRepository,
    private readonly customers: CustomerRepository,
  ) {}

  async claimGuestOrders(customer: OrderClaimCustomer): Promise<number> {
    const customerId = this.customerId(customer);
    const phone = this.phone(customer);
    if (!customerId || !phone) {
      this.logger.warn(
        `Guest order claim skipped for invalid customer ${customerId ?? 'unknown'} and phone ${phone ?? 'missing'}`,
      );
      return 0;
    }

    let session: ClientSession | undefined;
    let claimedCount = 0;
    try {
      session = await this.connection.startSession();
      await session.withTransaction(async () => {
        claimedCount = 0;
        const orderIds = await this.orders.findClaimableGuestOrderIds(
          phone,
          session!,
        );
        if (!orderIds.length) return;

        const modifiedCount = await this.orders.claimGuestOrders(
          phone,
          new Types.ObjectId(customerId),
          orderIds,
          session!,
        );
        if (modifiedCount !== orderIds.length)
          throw new Error(
            `Expected to claim ${orderIds.length} guest orders but updated ${modifiedCount}`,
          );

        await this.customers.addOrders(
          new Types.ObjectId(customerId),
          orderIds,
          session!,
        );
        claimedCount = orderIds.length;
      });

      if (claimedCount > 0)
        this.logger.log(
          `Claimed ${claimedCount} guest orders for customer ${customerId}`,
        );
      else
        this.logger.log(
          `No guest orders to claim for customer ${customerId} and phone ${phone}`,
        );
      return claimedCount;
    } catch (error: unknown) {
      this.logger.error(
        `Failed to claim guest orders for customer ${customerId} and phone ${phone}`,
        error instanceof Error ? error.stack : undefined,
      );
      return 0;
    } finally {
      if (session) {
        try {
          await session.endSession();
        } catch (error: unknown) {
          this.logger.error(
            `Failed to close guest order claim session for customer ${customerId} and phone ${phone}`,
            error instanceof Error ? error.stack : undefined,
          );
        }
      }
    }
  }

  private customerId(customer: OrderClaimCustomer): string | undefined {
    const id = customer?._id;
    return id && Types.ObjectId.isValid(id) ? id.toString() : undefined;
  }

  private phone(customer: OrderClaimCustomer): string | undefined {
    return typeof customer?.phone === 'string' && customer.phone.length > 0
      ? customer.phone
      : undefined;
  }
}
