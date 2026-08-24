import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({ collection: 'wishlists', timestamps: true, versionKey: false })
export class Wishlist {
  _id!: Types.ObjectId;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Customer',
    required: true,
  })
  customer!: Types.ObjectId;

  @Prop({
    type: [MongooseSchema.Types.ObjectId],
    ref: 'Product',
    default: [],
  })
  products!: Types.ObjectId[];

  createdAt!: Date;
  updatedAt!: Date;
}

export type WishlistDocument = HydratedDocument<Wishlist>;
export const WishlistSchema = SchemaFactory.createForClass(Wishlist);

WishlistSchema.index(
  { customer: 1 },
  { unique: true, name: 'wishlist_customer_unique' },
);
