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
import { OrderClaimService } from '../../orders/services/order-claim.service';

@Injectable()
export class AuthenticatedCustomerService {
  constructor(
    @InjectModel(Customer.name)
    private readonly customers: Model<CustomerDocument>,
    private readonly orderClaims: OrderClaimService,
  ) {}

  async findOrCreate(identity: FirebaseIdentity): Promise<AuthenticatedUser> {
    // 1. First try by Firebase UID
    let customer = await this.customers.findOne({
      firebaseUid: identity.firebaseUid,
    });

    if (!customer) {
      // 2. Existing customer with same phone? Link it.
      customer = await this.customers.findOne({
        phone: identity.phone,
      });

      if (customer) {
        customer.firebaseUid = identity.firebaseUid;

        if (identity.name && customer.name !== identity.name) {
          customer.name = identity.name;
        }

        await customer.save();
      } else {
        // 3. Brand new customer
        customer = await this.customers.create({
          firebaseUid: identity.firebaseUid,
          name: identity.name || 'Customer',
          phone: identity.phone,
          orders: [],
        });
      }
    }

    await this.orderClaims.claimGuestOrders({
      _id: customer._id,
      phone: identity.phone,
    });

    return {
      customerId: customer._id.toString(),
      firebaseUid: customer.firebaseUid,
      phone: customer.phone,
      name: customer.name,
    };
  }
}
