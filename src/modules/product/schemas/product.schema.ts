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
  ProductSpecification,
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
export class ProductSpecificationSchema implements ProductSpecification {
  @Prop({ required: true, trim: true })
  name!: string;

  @Prop({ required: true, trim: true })
  value!: string;

  @Prop({ trim: true })
  group?: string;
}

@Schema({ _id: false })
export class ProductVariantSchema implements ProductVariant {
  @Prop({ required: true, trim: true, uppercase: true })
  sku!: string;

  @Prop({ required: true, trim: true })
  name!: string;

  @Prop({ type: Map, of: String, default: {} })
  attributes!: Record<string, string>;

  @Prop({ min: 0 })
  price?: number;

  @Prop({ min: 0 })
  compareAtPrice?: number;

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
}

@Schema({ _id: false })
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
const ProductSpecificationDefinition = SchemaFactory.createForClass(
  ProductSpecificationSchema,
);
const ProductVariantDefinition =
  SchemaFactory.createForClass(ProductVariantSchema);
const ProductSeoDefinition = SchemaFactory.createForClass(ProductSeoSchema);
const ProductRatingDefinition =
  SchemaFactory.createForClass(ProductRatingSchema);

@Schema({ timestamps: true, collection: 'products', versionKey: false })
export class Product implements ProductCatalogItem {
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

  @Prop({ type: [ProductSpecificationDefinition], default: [] })
  specifications!: ProductSpecificationSchema[];

  @Prop({ required: true, min: 0 })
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
    shortDescription: 'text',
    longDescription: 'text',
    tags: 'text',
    'variants.sku': 'text',
  },
  {
    name: 'product_catalog_text_search',
    weights: { name: 10, 'variants.sku': 8, tags: 5, shortDescription: 3 },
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
