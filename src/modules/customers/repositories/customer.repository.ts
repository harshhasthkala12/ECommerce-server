import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Customer, CustomerDocument } from '../schemas/customer.schema';

@Injectable()
export class CustomerRepository {
  constructor(
    @InjectModel(Customer.name)
    private readonly model: Model<CustomerDocument>,
  ) {}

  findById(id: string): Promise<CustomerDocument | null> {
    return this.model.findById(id).exec();
  }

  updateName(id: string, name: string): Promise<CustomerDocument | null> {
    return this.model.findByIdAndUpdate(id, { name }, { new: true }).exec();
  }

  async addOrder(customerId: string, orderId: Types.ObjectId): Promise<void> {
    await this.model
      .updateOne(
        { _id: new Types.ObjectId(customerId) },
        { $addToSet: { orders: orderId } },
      )
      .exec();
  }
}
