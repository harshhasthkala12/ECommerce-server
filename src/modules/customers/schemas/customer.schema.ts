import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({ collection: 'customers', timestamps: true, versionKey: false })
export class Customer {
  _id!: Types.ObjectId;

  @Prop({ required: true, trim: true })
  firebaseUid!: string;

  @Prop({ required: true, trim: true })
  name!: string;

  @Prop({ required: true, trim: true })
  phone!: string;

  @Prop({
    type: [MongooseSchema.Types.ObjectId],
    ref: 'Order',
    default: [],
  })
  orders!: Types.ObjectId[];

  @Prop({ type: [MongooseSchema.Types.ObjectId], ref: 'Review', default: [] })
  reviews!: Types.ObjectId[];

  createdAt!: Date;
  updatedAt!: Date;
}

export type CustomerDocument = HydratedDocument<Customer>;
export const CustomerSchema = SchemaFactory.createForClass(Customer);

CustomerSchema.index(
  { firebaseUid: 1 },
  { unique: true, name: 'customer_firebase_uid_unique' },
);
CustomerSchema.index(
  { phone: 1 },
  { unique: true, name: 'customer_phone_unique' },
);
