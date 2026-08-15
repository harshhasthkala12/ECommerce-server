import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { CustomerStatus } from '../enums/customer-status.enum';
import type { CustomerAddress } from '../interfaces/customer.interface';

const AddressSchema = new MongooseSchema<CustomerAddress>(
  {
    label: { type: String, required: true, trim: true },
    fullName: { type: String, required: true, trim: true },
    phone: { type: String, required: true },
    addressLine1: { type: String, required: true, trim: true },
    addressLine2: { type: String, trim: true },
    landmark: { type: String, trim: true },
    city: { type: String, required: true, trim: true },
    state: { type: String, required: true, trim: true },
    postalCode: { type: String, required: true, trim: true },
    country: { type: String, required: true, uppercase: true, trim: true },
    isDefault: { type: Boolean, default: false },
  },
  { timestamps: true, versionKey: false },
);

@Schema({ collection: 'customers', timestamps: true, versionKey: false })
export class Customer {
  _id!: Types.ObjectId;

  @Prop({ trim: true })
  firebaseUid?: string;

  @Prop({ trim: true, lowercase: true })
  email?: string;

  @Prop()
  phone?: string;

  @Prop({ required: true, trim: true })
  name!: string;

  @Prop({
    type: String,
    enum: Object.values(CustomerStatus),
    default: CustomerStatus.ACTIVE,
  })
  status!: CustomerStatus;

  @Prop({ type: [AddressSchema], default: [] })
  addresses!: CustomerAddress[];

  // Reserved for a future Wishlist model; no duplicated product data is stored.
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Wishlist' })
  wishlist?: Types.ObjectId;

  @Prop()
  lastLoginAt?: Date;

  @Prop({ select: false })
  deletedAt?: Date;

  createdAt!: Date;
  updatedAt!: Date;
}

export type CustomerDocument = HydratedDocument<Customer>;
export const CustomerSchema = SchemaFactory.createForClass(Customer);

CustomerSchema.index(
  { firebaseUid: 1 },
  { unique: true, sparse: true, name: 'customer_firebase_uid_unique_sparse' },
);
CustomerSchema.index({ email: 1 }, { sparse: true, name: 'customer_email' });
CustomerSchema.index({ phone: 1 }, { sparse: true, name: 'customer_phone' });
CustomerSchema.index(
  { status: 1, createdAt: -1 },
  { name: 'customer_status_created_at' },
);
