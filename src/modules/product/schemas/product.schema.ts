import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { PRODUCT_STATUS } from '../../../common/constants/product-status.constant';
import type { ProductStatus } from '../../../common/constants/product-status.constant';
import type {
  ProductAttribute,
  ProductCatalogItem,
  ProductImage,
  ProductRating,
  ProductSeo,
  ProductCustomization,
  ProductVariant,
} from '../interfaces/product.interface';
import { PRODUCT_VALIDATION } from '../validation/product.validation';

@Schema({ _id: false })
export class ProductImageSchema implements ProductImage {
  @Prop({ required: true, trim: true })
  url!: string;

  @Prop({ trim: true })
  altText?: string;

  @Prop({ default: 0, min: 0 })
  position!: number;
}

@Schema({ _id: false })
export class ProductAttributeSchema implements ProductAttribute {
  @Prop({ required: true, trim: true })
  name!: string;

  @Prop({ type: [String], required: true, default: [] })
  values!: string[];
}

@Schema({ _id: false })
export class ProductCustomizationSchema implements ProductCustomization {
  @Prop({ default: false })
  text!: boolean;

  @Prop({ default: false })
  images!: boolean;

  @Prop({ default: false })
  spotifyLink!: boolean;
}

@Schema()
export class ProductVariantSchema implements ProductVariant {
  _id!: Types.ObjectId;
  @Prop({ required: true, trim: true, uppercase: true })
  sku!: string;

  @Prop({ required: true, trim: true })
  name!: string;

  @Prop({ type: Map, of: String, default: {} })
  attributes!: Record<string, string>;

  @Prop({
    required: true,
    min: 0,
    validate: {
      validator: (value: number) =>
        Number.isSafeInteger(Math.round(value * 100)) &&
        Math.abs(value * 100 - Math.round(value * 100)) <= 1e-7,
      message: 'Variant price must be rupees with at most two decimal places',
    },
  })
  price!: number;

  @Prop({ trim: true })
  imageUrl?: string;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Inventory',
    select: false,
  })
  stockReference?: Types.ObjectId;

  @Prop({ default: true })
  isActive!: boolean;

  @Prop({ default: true })
  isAvailable!: boolean;
}

@Schema({ _id: false })
export class ProductSeoSchema implements ProductSeo {
  @Prop({ trim: true, maxlength: 70 })
  title?: string;

  @Prop({ trim: true, maxlength: 170 })
  description?: string;

  @Prop({ type: [String], default: [] })
  keywords!: string[];

  @Prop({ trim: true })
  canonicalUrl?: string;
}

@Schema({ _id: false })
export class ProductRatingSchema implements ProductRating {
  @Prop({ default: 0, min: 0, max: 5 })
  average!: number;

  @Prop({ type: Map, of: Number, default: {} })
  distribution!: Record<string, number>;
}

const ProductImageDefinition = SchemaFactory.createForClass(ProductImageSchema);
const ProductAttributeDefinition = SchemaFactory.createForClass(
  ProductAttributeSchema,
);
const ProductCustomizationDefinition = SchemaFactory.createForClass(
  ProductCustomizationSchema,
);
const ProductVariantDefinition =
  SchemaFactory.createForClass(ProductVariantSchema);
const ProductSeoDefinition = SchemaFactory.createForClass(ProductSeoSchema);
const ProductRatingDefinition =
  SchemaFactory.createForClass(ProductRatingSchema);

const PRODUCT_ID_CHARACTERS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export function generateProductId(): string {
  return Array.from(
    { length: 10 },
    () =>
      PRODUCT_ID_CHARACTERS[
        Math.floor(Math.random() * PRODUCT_ID_CHARACTERS.length)
      ],
  ).join('');
}

@Schema({ timestamps: true, collection: 'products', versionKey: false })
export class Product implements ProductCatalogItem {
  @Prop({
    required: true,
    unique: true,
    sparse: true,
    match: /^[A-Za-z0-9]{10}$/,
    default: generateProductId,
  })
  productId!: string;

  @Prop({
    required: true,
    trim: true,
    maxlength: PRODUCT_VALIDATION.NAME_MAX_LENGTH,
  })
  name!: string;

  @Prop({
    required: true,
    trim: true,
    lowercase: true,
    maxlength: PRODUCT_VALIDATION.SLUG_MAX_LENGTH,
  })
  slug!: string;

  @Prop({
    trim: true,
    maxlength: PRODUCT_VALIDATION.SHORT_DESCRIPTION_MAX_LENGTH,
  })
  shortDescription?: string;

  @Prop({ trim: true })
  longDescription?: string;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Category',
    required: true,
  })
  category!: Types.ObjectId;

  @Prop({
    type: [ProductImageDefinition],
    default: [],
    validate: {
      validator: (images: ProductImageSchema[]) =>
        images.length <= PRODUCT_VALIDATION.MAX_IMAGES,
      message: `A product cannot have more than ${PRODUCT_VALIDATION.MAX_IMAGES} images`,
    },
  })
  images!: ProductImageSchema[];

  @Prop({ type: [ProductVariantDefinition], default: [] })
  variants!: ProductVariantSchema[];

  @Prop({ type: [ProductAttributeDefinition], default: [] })
  attributes!: ProductAttributeSchema[];

  @Prop({ type: ProductCustomizationDefinition, default: () => ({}) })
  customization!: ProductCustomizationSchema;

  @Prop({
    required: true,
    min: 0,
    validate: {
      validator: Number.isInteger,
      message: 'Product pricing must be an integer',
    },
  })
  pricing!: number;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Inventory',
    select: false,
  })
  stockReference?: Types.ObjectId;

  @Prop({ type: ProductSeoDefinition, default: () => ({}) })
  seo!: ProductSeoSchema;

  @Prop({
    type: String,
    required: true,
    enum: Object.values(PRODUCT_STATUS),
    default: PRODUCT_STATUS.DRAFT,
  })
  status!: ProductStatus;

  @Prop({
    type: [String],
    default: [],
    validate: {
      validator: (tags: string[]) => tags.length <= PRODUCT_VALIDATION.MAX_TAGS,
      message: `A product cannot have more than ${PRODUCT_VALIDATION.MAX_TAGS} tags`,
    },
  })
  tags!: string[];

  @Prop({ type: [MongooseSchema.Types.ObjectId], ref: 'Review', default: [] })
  review_id!: Types.ObjectId[];

  @Prop({ type: ProductRatingDefinition, default: () => ({}) })
  ratings!: ProductRatingSchema;

  @Prop({ default: 0, min: 0 })
  reviewCount!: number;

  @Prop({ default: true })
  isAvailable!: boolean;

  @Prop({ default: false })
  isFeatured!: boolean;

  createdAt!: Date;
  updatedAt!: Date;
}

export type ProductDocument = HydratedDocument<Product>;
export const ProductSchema = SchemaFactory.createForClass(Product);

ProductSchema.index(
  { 'variants._id': 1 },
  { unique: true, sparse: true, name: 'product_variant_id_unique' },
);

ProductSchema.index({ slug: 1 }, { unique: true, name: 'product_slug_unique' });
ProductSchema.index({ category: 1 }, { name: 'product_category' });
ProductSchema.index({ status: 1 }, { name: 'product_status' });
ProductSchema.index(
  { category: 1, status: 1, createdAt: -1 },
  { name: 'product_catalog_listing' },
);
ProductSchema.index(
  { category: 1, status: 1, pricing: 1 },
  { name: 'product_category_price_listing' },
);
ProductSchema.index(
  { category: 1, status: 1, 'ratings.average': -1, reviewCount: -1 },
  { name: 'product_category_rating_listing' },
);
ProductSchema.index(
  { status: 1, pricing: 1 },
  { name: 'product_status_price' },
);
ProductSchema.index(
  { status: 1, isAvailable: 1, createdAt: -1 },
  { name: 'product_availability_listing' },
);
ProductSchema.index(
  { status: 1, isFeatured: 1, createdAt: -1 },
  { name: 'product_featured_listing' },
);
ProductSchema.index(
  {
    name: 'text',
    productId: 'text',
    shortDescription: 'text',
    longDescription: 'text',
    tags: 'text',
    'variants.sku': 'text',
  },
  {
    name: 'product_catalog_text_search',
    weights: {
      name: 10,
      productId: 8,
      'variants.sku': 8,
      tags: 5,
      shortDescription: 3,
    },
    default_language: 'english',
  },
);
ProductSchema.index(
  { 'variants.sku': 1 },
  {
    unique: true,
    sparse: true,
    name: 'product_variant_sku_unique',
  },
);
ProductSchema.index(
  { isFeatured: 1, status: 1 },
  { name: 'product_featured_status' },
);
ProductSchema.index(
  { status: 1, isAvailable: 1 },
  { name: 'product_status_availability' },
);
