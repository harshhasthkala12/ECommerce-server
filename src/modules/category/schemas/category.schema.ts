import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import type {
  CategoryImage,
  CategorySeo,
  CategoryTreeItem,
} from '../interfaces/category.interface';
import { CATEGORY_VALIDATION } from '../validation/category.validation';

@Schema({ _id: false })
export class CategoryImageSchema implements CategoryImage {
  @Prop({ required: true, trim: true })
  url!: string;
}

@Schema({ _id: false })
export class CategorySeoSchema implements CategorySeo {
  @Prop({ trim: true, maxlength: CATEGORY_VALIDATION.SEO_TITLE_MAX_LENGTH })
  title?: string;

  @Prop({
    trim: true,
    maxlength: CATEGORY_VALIDATION.SEO_DESCRIPTION_MAX_LENGTH,
  })
  description?: string;

  @Prop({ type: [String], default: [] })
  keywords!: string[];
}

const CategoryImageDefinition =
  SchemaFactory.createForClass(CategoryImageSchema);
const CategorySeoDefinition = SchemaFactory.createForClass(CategorySeoSchema);

@Schema({ timestamps: true, collection: 'categories', versionKey: false })
export class Category implements CategoryTreeItem {
  @Prop({
    required: true,
    trim: true,
    maxlength: CATEGORY_VALIDATION.NAME_MAX_LENGTH,
  })
  name!: string;

  @Prop({
    required: true,
    lowercase: true,
    trim: true,
    maxlength: CATEGORY_VALIDATION.SLUG_MAX_LENGTH,
  })
  slug!: string;

  @Prop({
    trim: true,
    maxlength: CATEGORY_VALIDATION.DESCRIPTION_MAX_LENGTH,
  })
  description?: string;

  @Prop({ type: CategoryImageDefinition })
  image?: CategoryImageSchema;

  @Prop({ type: CategorySeoDefinition, default: () => ({}) })
  seo!: CategorySeoSchema;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Category',
    default: null,
  })
  parent?: Types.ObjectId | null;

  @Prop({
    type: [MongooseSchema.Types.ObjectId],
    ref: 'Category',
    default: [],
  })
  ancestors!: Types.ObjectId[];

  @Prop({ default: 0, min: 0 })
  level!: number;

  @Prop({ default: 0, min: 0 })
  productCount!: number;

  @Prop({ default: true })
  isActive!: boolean;

  createdAt!: Date;
  updatedAt!: Date;
}

export type CategoryDocument = HydratedDocument<Category>;
export const CategorySchema = SchemaFactory.createForClass(Category);

CategorySchema.index(
  { slug: 1 },
  { unique: true, name: 'category_slug_unique' },
);
CategorySchema.index(
  { parent: 1, isActive: 1 },
  { name: 'category_children_listing' },
);
CategorySchema.index(
  { ancestors: 1, isActive: 1 },
  { name: 'category_subtree' },
);
CategorySchema.index(
  { isActive: 1, level: 1 },
  { name: 'category_tree_listing' },
);
CategorySchema.index(
  { productCount: 1, isActive: 1 },
  { name: 'category_product_count_listing' },
);
CategorySchema.index(
  { name: 'text', description: 'text', 'seo.keywords': 'text' },
  {
    name: 'category_text_search',
    weights: { name: 10, 'seo.keywords': 5, description: 2 },
    default_language: 'english',
  },
);
