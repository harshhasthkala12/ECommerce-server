import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { CustomerStatus } from '../enums/customer-status.enum';
import { Customer, CustomerDocument } from '../schemas/customer.schema';

@Injectable()
export class CustomerRepository {
  constructor(
    @InjectModel(Customer.name)
    private readonly model: Model<CustomerDocument>,
  ) {}

  create(data: Partial<Customer>): Promise<CustomerDocument> {
    return this.model.create(data);
  }

  findActiveById(id: string): Promise<CustomerDocument | null> {
    return this.model
      .findOne({
        _id: new Types.ObjectId(id),
        status: { $ne: CustomerStatus.DELETED },
      })
      .exec();
  }

  findByFirebaseUid(firebaseUid: string): Promise<CustomerDocument | null> {
    return this.model
      .findOne({ firebaseUid, status: { $ne: CustomerStatus.DELETED } })
      .exec();
  }

  save(customer: CustomerDocument): Promise<CustomerDocument> {
    return customer.save();
  }
}
