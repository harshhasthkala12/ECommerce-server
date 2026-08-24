import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  AuthenticatedUser,
  FirebaseIdentity,
} from '../interfaces/authenticated-user.interface';
import {
  Customer,
  CustomerDocument,
} from '../../customers/schemas/customer.schema';

@Injectable()
export class AuthenticatedCustomerService {
  constructor(
    @InjectModel(Customer.name)
    private readonly customers: Model<CustomerDocument>,
  ) {}

  async findOrCreate(identity: FirebaseIdentity): Promise<AuthenticatedUser> {
    const customer = await this.customers
      .findOneAndUpdate(
        { firebaseUid: identity.firebaseUid },
        {
          $set: { phone: identity.phone },
          $setOnInsert: {
            firebaseUid: identity.firebaseUid,
            name: identity.name,
            orders: [],
          },
        },
        { new: true, upsert: true, setDefaultsOnInsert: true },
      )
      .exec();
    return {
      customerId: customer._id.toString(),
      firebaseUid: customer.firebaseUid,
      phone: customer.phone,
      name: customer.name,
    };
  }
}
