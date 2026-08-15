import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { OrderQueryDto, OrderSort } from '../dto/order-query.dto';
import { Order, OrderDocument } from '../schemas/order.schema';

@Injectable()
export class OrderRepository {
  constructor(
    @InjectModel(Order.name) private readonly model: Model<OrderDocument>,
  ) {}

  create(data: Partial<Order>): Promise<OrderDocument> {
    return this.model.create(data);
  }
  findByIdempotency(
    accessTokenHash: string,
    idempotencyKeyHash: string,
  ): Promise<Order | null> {
    return this.model
      .findOne({ accessTokenHash, idempotencyKeyHash })
      .select('+accessTokenHash +idempotencyKeyHash +requestFingerprint')
      .lean<Order>()
      .exec();
  }
  findAuthorized(
    orderNumber: string,
    accessTokenHash: string,
  ): Promise<Order | null> {
    return this.model
      .findOne({ orderNumber, accessTokenHash })
      .lean<Order>()
      .exec();
  }
  async list(
    accessTokenHash: string,
    query: OrderQueryDto,
  ): Promise<{ items: Order[]; total: number }> {
    const filter = {
      accessTokenHash,
      ...(query.status ? { status: query.status } : {}),
    };
    const [items, total] = await Promise.all([
      this.model
        .find(filter)
        .sort({ createdAt: query.sort === OrderSort.OLDEST ? 1 : -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean<Order[]>()
        .exec(),
      this.model.countDocuments(filter).exec(),
    ]);
    return { items, total };
  }
}
