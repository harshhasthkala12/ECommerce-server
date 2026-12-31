import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export const REVIEW_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

@Schema({
  collection: 'reviews',
  timestamps: true,
  versionKey: false,
  autoCreate: false,
  autoIndex: false,
})
export class Review {
  _id!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Product', required: true })
  product_id!: Types.ObjectId;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Customer',
    required: true,
  })
  customer_id!: Types.ObjectId;

  @Prop({ required: true, trim: true, minlength: 1, maxlength: 200 })
  customer_name!: string;

  @Prop({
    required: true,
    type: Number,
    min: 1,
    max: 5,
    validate: Number.isInteger,
  })
  rating!: number;

  @Prop({ required: true, trim: true, minlength: 1, maxlength: 5000 })
  comment!: string;

  @Prop({ type: [String], default: [] })
  images!: string[];

  // Private storage paths are kept separately so cleanup never trusts a supplied URL.
  @Prop({ type: [String], default: [], select: false })
  image_paths!: string[];

  @Prop({
    type: String,
    enum: REVIEW_STATUSES,
    default: 'pending',
    required: true,
  })
  status!: ReviewStatus;

  createdAt!: Date;
  updatedAt!: Date;
}

export type ReviewDocument = HydratedDocument<Review>;
export const ReviewSchema = SchemaFactory.createForClass(Review);
ReviewSchema.index(
  { product_id: 1, customer_id: 1 },
  {
    unique: true,
    partialFilterExpression: { customer_id: { $exists: true } },
    name: 'review_product_customer_unique',
  },
);
ReviewSchema.index(
  { product_id: 1, status: 1, createdAt: -1 },
  { name: 'review_public_listing' },
);
ReviewSchema.index(
  { customer_id: 1, createdAt: -1 },
  { name: 'review_customer_listing' },
);
