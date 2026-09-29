import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export const BLOG_STATUS = {
  DRAFT: 'draft',
  PUBLISHED: 'published',
} as const;

export type BlogStatus = (typeof BLOG_STATUS)[keyof typeof BLOG_STATUS];

@Schema({ _id: false })
export class BlogCoverImage {
  @Prop({ required: true, trim: true })
  url!: string;

  @Prop({ trim: true, default: '' })
  altText!: string;
}

@Schema({ _id: false })
export class BlogComment {
  @Prop({ required: true, trim: true })
  name!: string;

  @Prop({ required: true, trim: true })
  number!: string;

  @Prop({ required: true, trim: true })
  comment!: string;
}

@Schema({ _id: false })
export class BlogSeo {
  @Prop({ required: true, trim: true })
  metaTitle!: string;

  @Prop({ required: true, trim: true })
  metaDescription!: string;

  @Prop({ type: [String], default: [] })
  keywords!: string[];
}

const BlogCoverImageSchema = SchemaFactory.createForClass(BlogCoverImage);
const BlogCommentSchema = SchemaFactory.createForClass(BlogComment);
const BlogSeoSchema = SchemaFactory.createForClass(BlogSeo);

@Schema({ timestamps: true, collection: 'blogs', versionKey: false })
export class Blog {
  @Prop({ required: true, match: /^BLG-\d{6}$/ })
  blogId!: string;

  @Prop({ required: true, trim: true })
  title!: string;

  @Prop({ required: true, trim: true, lowercase: true })
  slug!: string;

  @Prop({ required: true, trim: true })
  excerpt!: string;

  @Prop({ required: true, trim: true })
  content!: string;

  @Prop({ type: BlogCoverImageSchema, required: true })
  coverImage!: BlogCoverImage;

  @Prop({ required: true, trim: true })
  author!: string;

  @Prop({ type: [String], default: [] })
  tags!: string[];

  @Prop({
    type: String,
    required: true,
    enum: Object.values(BLOG_STATUS),
    default: BLOG_STATUS.DRAFT,
  })
  status!: BlogStatus;

  @Prop({ default: 0, min: 0 })
  likes!: number;

  @Prop({ type: [BlogCommentSchema], default: [] })
  comments!: BlogComment[];

  @Prop({ type: BlogSeoSchema, required: true })
  seo!: BlogSeo;

  @Prop()
  publishedAt?: Date;

  createdAt!: Date;
  updatedAt!: Date;
}

export type BlogDocument = HydratedDocument<Blog>;
export const BlogSchema = SchemaFactory.createForClass(Blog);
